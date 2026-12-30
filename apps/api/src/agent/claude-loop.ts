import Anthropic from '@anthropic-ai/sdk';

type Message = Anthropic.Beta.BetaMessageParam;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;

/** A conversation with Claude. It only ever grows: Claude's thinking is valid only after the exact same start. */
export interface ClaudeConversation {
  model: string;
  messages: Message[];
  /** Size of the last request. A new conversation is started when this gets large. */
  contextTokens: number;
  /** The saved conversation of the Claude Code program, when the agent runs through it. */
  sessionId?: string;
  /** Ends when that program has finished writing the previous turn. */
  settling?: Promise<void>;
}

export interface ToolOutcome {
  content: ToolResult['content'];
  isError?: boolean;
  /** Ends the run after this step: the user has to do something, or the task is finished. */
  stop?: 'paused' | 'finished';
}

export interface ClaudeToolBox {
  definitions: Array<{ name: string; description: string; input_schema: Record<string, unknown> }>;
  run: (name: string, input: unknown) => Promise<ToolOutcome>;
}

export interface ClaudeLoopOptions {
  apiKey: string;
  baseUrl: string;
  system: string;
  conversation: ClaudeConversation;
  tools: ClaudeToolBox;
  signal: AbortSignal;
  /** Messages the user wrote while the agent was working. Called once per step. */
  takeUserMessages: () => string[];
  onThinking: (text: string) => void;
  onText: (text: string) => void;
  onWaiting: () => void;
  maxSteps?: number;
  maxMinutes?: number;
}

export type ClaudeLoopEnd =
  | { kind: 'finished' | 'answered' | 'paused' | 'stopped'; steps: number }
  | { kind: 'failed'; steps: number; message: string };

const OFFICIAL_HOST = 'api.anthropic.com';
const MAX_OUTPUT_TOKENS = 16_000;

/** The settings screen stores the full messages address; the SDK wants only the start of it. */
export function toSdkBaseUrl(raw: string): string {
  const base = (raw || `https://${OFFICIAL_HOST}`).trim().replace(/\/+$/, '');
  return base.replace(/\/v1(?:\/messages)?$/i, '');
}

function isOfficial(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === OFFICIAL_HOST;
  } catch {
    return false;
  }
}

/** Models from before adaptive thinking reject these settings, so they run without them. */
function thinkingSettings(model: string) {
  if (/claude-3|haiku-4|sonnet-4-(?:0|2|5)|opus-4-(?:0|1|2|5)/i.test(model)) return {};
  return {
    thinking: { type: 'adaptive' as const, display: 'summarized' as const },
    output_config: { effort: 'medium' as const },
  };
}

/** When Claude's safety filter declines a normal request by mistake, another Claude model answers instead. */
function fallbackSettings(model: string, official: boolean) {
  if (!official || !/claude-(?:fable-5|opus-5|sonnet-5-[56])/i.test(model)) return {};
  return { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const };
}

function explainError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return 'Claude did not accept your API key. Open "AI engine" and check the key.';
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return 'Your Claude account may not use this model. Open "AI engine" and choose another one.';
  }
  if (error instanceof Anthropic.NotFoundError) {
    return 'Claude does not know the chosen model. Open "AI engine" and check the model name.';
  }
  if (error instanceof Anthropic.RateLimitError) {
    return 'Claude is getting too many requests from your account. Wait a minute, then send your message again.';
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return 'Could not reach Claude. Check the internet connection, then send your message again.';
  }
  if (error instanceof Anthropic.APIError) {
    const detail = error.message.replace(/sk-ant-[\w-]+/g, '[key]').slice(0, 220);
    return `Claude could not answer: ${detail}`;
  }
  return 'The answer from Claude could not be read. Send your message again.';
}

/** Runs the agent until it finishes, needs the user, is stopped, or reaches a limit. */
export async function runClaudeLoop(options: ClaudeLoopOptions): Promise<ClaudeLoopEnd> {
  const { conversation, tools, signal } = options;
  const { messages, model } = conversation;
  const baseURL = toSdkBaseUrl(options.baseUrl);
  const official = isOfficial(baseURL);
  const client = new Anthropic({
    apiKey: options.apiKey,
    authToken: null,
    baseURL,
    maxRetries: 3,
    timeout: 5 * 60_000,
    // Some gateways in front of Claude still read the key from this header.
    defaultHeaders: official ? undefined : { 'x-api-key': options.apiKey },
  });
  const definitions = tools.definitions.map((tool) => ({
    ...tool,
    input_schema: { ...tool.input_schema, type: 'object' as const },
    ...(official ? { eager_input_streaming: true } : {}),
  }));

  const maxSteps = options.maxSteps ?? 45;
  const deadline = Date.now() + (options.maxMinutes ?? 20) * 60_000;
  const seen = new Map<string, number>();
  let badAnswers = 0;
  let steps = 0;

  while (steps < maxSteps && Date.now() < deadline) {
    if (signal.aborted) return { kind: 'stopped', steps };
    steps += 1;
    options.onWaiting();

    let answer: Anthropic.Beta.BetaMessage;
    try {
      answer = await client.beta.messages
        .stream(
          {
            model,
            max_tokens: MAX_OUTPUT_TOKENS,
            system: options.system,
            tools: definitions,
            messages,
            cache_control: { type: 'ephemeral' },
            ...thinkingSettings(model),
            ...fallbackSettings(model, official),
          },
          { signal },
        )
        .finalMessage();
    } catch (error) {
      if (signal.aborted) return { kind: 'stopped', steps };
      // Only an answer that arrived damaged is asked for again; the SDK already repeats failed requests.
      if (!(error instanceof Anthropic.APIError) && ++badAnswers <= 2) continue;
      return { kind: 'failed', steps, message: explainError(error) };
    }

    const { usage } = answer;
    conversation.contextTokens =
      usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);

    if (answer.stop_reason === 'schema_enforcement_failed' && ++badAnswers <= 2) continue;
    if (answer.stop_reason === 'refusal' || answer.stop_reason === 'schema_enforcement_failed') {
      // The same conversation would be declined again, so the next message starts a new one.
      conversation.contextTokens = Number.POSITIVE_INFINITY;
      return {
        kind: 'failed',
        steps,
        message: 'Claude declined this request. Try to say it in another way, or continue by hand on the left.',
      };
    }

    messages.push({ role: 'assistant', content: answer.content });
    for (const block of answer.content) {
      if (block.type === 'thinking' && block.thinking.trim()) options.onThinking(block.thinking.trim());
      if (block.type === 'text' && block.text.trim()) options.onText(block.text.trim());
    }

    const calls = answer.content.filter((block) => block.type === 'tool_use');
    if (answer.stop_reason === 'pause_turn') continue;
    if (answer.stop_reason !== 'tool_use') {
      if (answer.stop_reason === 'max_tokens' && ++badAnswers <= 2) {
        // The last call may be cut off, so none of them is run.
        messages.push({
          role: 'user',
          content: [
            ...calls.map((call) => toolResult(call.id, { content: 'Not run: the answer was cut off.', isError: true })),
            { type: 'text', text: 'Your answer was too long and was cut off. Go on in smaller steps.' },
          ],
        });
        continue;
      }
      if (calls.length > 0) {
        messages.push({
          role: 'user',
          content: calls.map((call) => toolResult(call.id, { content: 'Not run.', isError: true })),
        });
      }
      if (answer.stop_reason === 'model_context_window_exceeded') {
        conversation.contextTokens = Number.POSITIVE_INFINITY;
        return { kind: 'answered', steps };
      }
      const late = options.takeUserMessages();
      if (late.length > 0) {
        messages.push({ role: 'user', content: late.join('\n\n') });
        continue;
      }
      return { kind: 'answered', steps };
    }

    const results: ToolResult[] = [];
    let stop: ToolOutcome['stop'];
    for (const call of calls) {
      if (signal.aborted || stop) {
        const content = stop ? 'Not run: the step before it ended this turn.' : 'Not run: the user pressed Stop.';
        results.push(toolResult(call.id, { content, isError: true }));
        continue;
      }
      let outcome: ToolOutcome;
      try {
        outcome = await tools.run(call.name, call.input);
      } catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 300) : 'unknown problem';
        outcome = { content: `This did not work: ${reason}`, isError: true };
      }
      stop = outcome.stop;

      const key = `${call.name}:${JSON.stringify(call.input)}:${JSON.stringify(outcome.content).slice(0, 4000)}`;
      const times = (seen.get(key) ?? 0) + 1;
      seen.set(key, times);
      if (times >= 5) {
        results.push(toolResult(call.id, outcome));
        for (const rest of calls.slice(calls.indexOf(call) + 1)) {
          results.push(toolResult(rest.id, { content: 'Not run.', isError: true }));
        }
        messages.push({ role: 'user', content: results });
        return { kind: 'failed', steps, message: 'I kept getting the same result, so I stopped. Tell me how to go on.' };
      }
      results.push(toolResult(call.id, outcome, times >= 3));
    }

    const written = signal.aborted ? [] : options.takeUserMessages();
    messages.push({
      role: 'user',
      content: [
        ...results,
        ...written.map((text) => ({
          type: 'text' as const,
          text: `The user sent this message while you were working:\n${text}`,
        })),
      ],
    });
    if (signal.aborted) return { kind: 'stopped', steps };
    // A message that came in at the last moment is still answered.
    if (stop && (stop === 'paused' || written.length === 0)) return { kind: stop, steps };
  }
  return {
    kind: 'failed',
    steps,
    message: 'This task is taking very long, so I stopped to let you look. Write "go on" if I should continue.',
  };
}

function toolResult(id: string, outcome: ToolOutcome, repeated = false): ToolResult {
  const note = 'You have now done exactly this several times with the same result. Try something else, or ask the user.';
  let content = outcome.content;
  if (repeated) {
    content = typeof content === 'string' ? `${content}\n\n${note}` : [...(content ?? []), { type: 'text', text: note }];
  }
  return { type: 'tool_result', tool_use_id: id, content, ...(outcome.isError ? { is_error: true } : {}) };
}
