import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { serverPlan } from './claude-plan-owner.js';
import type { ClaudeLoopEnd, ClaudeLoopOptions, ClaudeToolBox, ToolOutcome } from './claude-loop.js';

/**
 * Runs the agent through the Claude Code program that the user installed and signed in to on this computer.
 * No API key is needed: it uses the user's own Claude plan. ApplyPilot never sees or handles that sign-in.
 *
 * All built-in tools of the program (files, commands, web) are off. The only thing it can use is the
 * browser toolbox of ApplyPilot, served to it on a private address of this computer, so the same safety
 * checks apply as with an API key.
 */

const SERVER_NAME = 'applypilot';
const MAX_TURNS = 120;
const MAX_MINUTES = 30;
/** How long the program may take to write its last words after the task was handed over. */
const SETTLE_MS = 25_000;
const REPEATED = 'You have now done exactly this several times with the same result. Try something else, or ask the user.';

export interface ClaudeCodeStatus {
  installed: boolean;
  signedIn: boolean;
  /** Paid by use with an API key instead of a Claude plan. */
  usesKey: boolean;
}

async function isFile(file: string): Promise<boolean> {
  return fs.stat(file).then((s) => s.isFile(), () => false);
}

/** The program as Anthropic publishes it. A start script (.cmd) is skipped, because it would need a command shell. */
export async function findClaudeCode(): Promise<string | null> {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const chosen = (process.env.CLAUDE_CODE_PATH ?? '').trim();
  const places = [
    ...(chosen ? [chosen] : []),
    path.join(os.homedir(), '.local', 'bin', name),
    ...(process.env.PATH ?? process.env.Path ?? '')
      .split(path.delimiter)
      .filter(Boolean)
      .map((dir) => path.join(dir, name)),
  ];
  for (const place of places) {
    if (await isFile(place)) return place;
  }
  return null;
}

/** Settings of ApplyPilot itself that the program has no use for. */
const APP_SECRET_RE = /SECRET|PASSWORD|DATABASE_URL|SUPABASE|GMAIL|BREVO|SMTP|PGPASS/i;

function programEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  // Started from inside another Claude session, its settings would point to that session and its account.
  const insideClaude = Boolean(process.env.CLAUDECODE);
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (APP_SECRET_RE.test(key)) continue;
    if (insideClaude && /^(?:CLAUDE|ANTHROPIC)/i.test(key)) continue;
    out[key] = value;
  }
  return { ...out, ...extra };
}

let lastStatus: { at: number; value: ClaudeCodeStatus } | null = null;

export async function claudeCodeStatus(fresh = false): Promise<ClaudeCodeStatus> {
  if (!fresh && lastStatus && Date.now() - lastStatus.at < 15_000) return lastStatus.value;
  const program = await findClaudeCode();
  let value: ClaudeCodeStatus = { installed: false, signedIn: false, usesKey: false };
  if (program) {
    const text = await new Promise<string>((resolve) => {
      execFile(program, ['auth', 'status', '--json'], { env: programEnv(), timeout: 15_000, windowsHide: true }, (_err, stdout) =>
        resolve(String(stdout ?? '')),
      );
    });
    value = { installed: true, signedIn: false, usesKey: false };
    try {
      const parsed = JSON.parse(text) as { loggedIn?: boolean; authMethod?: string };
      value.signedIn = parsed.loggedIn === true;
      value.usesKey = value.signedIn && /key|console/i.test(parsed.authMethod ?? '');
    } catch {
      // An answer that cannot be read counts as not signed in.
    }
  }
  lastStatus = { at: Date.now(), value };
  return value;
}

export const NOT_INSTALLED =
  'Claude Code is not installed on this computer yet. Do the two steps in "AI engine" to connect your Claude plan.';
export function notSignedIn(): string {
  return serverPlan().on
    ? 'The Claude sign-in of this server does not work or has ended. Run "claude setup-token" on your computer and put the new token into the server setting CLAUDE_CODE_OAUTH_TOKEN.'
    : 'Claude Code is not signed in on this computer. Do step 2 in "AI engine", then send your message again.';
}

function explain(kind: string, detail: string): string {
  switch (kind) {
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
      return notSignedIn();
    case 'rate_limit':
      return 'Your Claude plan has reached its limit for now. Wait until it resets, then write "go on".';
    case 'billing_error':
    case 'account_on_hold':
      return 'Your Claude account cannot be used right now. Check your plan on claude.ai.';
    case 'model_not_found':
      return 'Your Claude plan does not have the chosen model. Open "AI engine" and choose another one.';
    case 'overloaded':
    case 'server_error':
      return 'Claude is busy right now. Wait a minute, then write "go on".';
    default: {
      const text = detail.replace(/sk-ant-[\w-]+/g, '[key]').replaceAll(process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim() || '\0', '[key]').replace(/\s+/g, ' ').trim().slice(0, 220);
      return text ? `Claude could not go on: ${text}` : 'Claude stopped without an answer. Send your message again.';
    }
  }
}

type RpcRequest = { id?: string | number | null; method?: string; params?: Record<string, unknown> };

function toMcpContent(content: ToolOutcome['content']): Array<Record<string, unknown>> {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return (content ?? []).map((block) => {
    if (block.type === 'image' && block.source.type === 'base64') {
      return { type: 'image', data: block.source.data, mimeType: block.source.media_type };
    }
    return { type: 'text', text: block.type === 'text' ? block.text : '' };
  });
}

/** Offers the toolbox on a random port of this computer, only to the program that knows the token. */
async function serveTools(
  definitions: ClaudeToolBox['definitions'],
  call: (name: string, input: unknown) => Promise<ToolOutcome>,
): Promise<{ url: string; token: string; close: () => void }> {
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(`Bearer ${token}`);
  const answer = async (request: RpcRequest): Promise<unknown> => {
    switch (request.method) {
      case 'initialize':
        return {
          protocolVersion: String(request.params?.protocolVersion ?? '2025-06-18'),
          capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: '1.0.0' },
        };
      case 'ping':
        return {};
      case 'tools/list':
        return {
          tools: definitions.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: { ...tool.input_schema, type: 'object' },
          })),
        };
      case 'tools/call': {
        const outcome = await call(String(request.params?.name ?? ''), request.params?.arguments ?? {});
        return { content: toMcpContent(outcome.content), isError: Boolean(outcome.isError) };
      }
      default:
        return undefined;
    }
  };

  const server = http.createServer((req, res) => {
    const given = Buffer.from(req.headers.authorization ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      res.writeHead(401).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(req.method === 'DELETE' ? 200 : 405).end();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 2_000_000) req.destroy();
      else chunks.push(chunk);
    });
    req.on('end', () => {
      void (async () => {
        let request: RpcRequest;
        try {
          request = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RpcRequest;
        } catch {
          res.writeHead(400).end();
          return;
        }
        if (request.id === undefined || request.id === null) {
          res.writeHead(202).end();
          return;
        }
        const result = await answer(request);
        const body =
          result === undefined
            ? { jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Unknown method' } }
            : { jsonrpc: '2.0', id: request.id, result };
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      })();
    });
  });
  server.requestTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    token,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

interface StreamLine {
  type?: string;
  subtype?: string;
  session_id?: string;
  error?: string;
  attempt?: number;
  is_error?: boolean;
  result?: string;
  message?: {
    content?: Array<{ type: string; text?: string; thinking?: string }>;
    usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  };
}

/** Same contract as `runClaudeLoop`, with the user's own Claude plan instead of an API key. */
export async function runClaudeCodeLoop(options: ClaudeLoopOptions): Promise<ClaudeLoopEnd> {
  const { conversation, signal } = options;
  let steps = 0;
  // Without a saved session the next message has to bring everything along again.
  const failed = (message: string): ClaudeLoopEnd => {
    if (!conversation.sessionId) conversation.messages.length = 0;
    return { kind: 'failed', steps, message };
  };

  await conversation.settling;
  if (signal.aborted) return { kind: 'stopped', steps };
  const program = await findClaudeCode();
  if (!program) return failed(NOT_INSTALLED);

  const seen = new Map<string, number>();
  let stop: ToolOutcome['stop'];
  let failure = '';
  let handOver: (end: ClaudeLoopEnd) => void = () => undefined;
  const handedOver = new Promise<ClaudeLoopEnd>((resolve) => (handOver = resolve));
  let child: ChildProcess | null = null;
  const say = (text: string) => {
    if (child?.stdin?.writable) {
      child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`);
    }
  };

  let queue: Promise<unknown> = Promise.resolve();
  const runTool = async (name: string, input: unknown): Promise<ToolOutcome> => {
    if (signal.aborted) return { content: 'Not run: the user pressed Stop.', isError: true };
    if (stop || failure) return { content: 'Not run: this turn is over. Write nothing more.', isError: true };
    let outcome: ToolOutcome;
    try {
      outcome = await options.tools.run(name, input);
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 300) : 'unknown problem';
      outcome = { content: `This did not work: ${reason}`, isError: true };
    }
    const key = `${name}:${JSON.stringify(input)}:${JSON.stringify(outcome.content).slice(0, 4000)}`;
    const times = (seen.get(key) ?? 0) + 1;
    seen.set(key, times);
    if (times >= 5) {
      failure = 'I kept getting the same result, so I stopped. Tell me how to go on.';
      setTimeout(() => child?.kill(), 200);
    } else if (times >= 3 && typeof outcome.content === 'string') {
      outcome = { ...outcome, content: `${outcome.content}\n\n${REPEATED}` };
    }
    if (outcome.stop) {
      stop = outcome.stop;
      const text = typeof outcome.content === 'string' ? outcome.content : '';
      outcome = { ...outcome, content: `${text}\nYour turn ends here. Do not call another tool and write nothing more.` };
      // The user can answer at once; the program finishes its turn in the background.
      setTimeout(() => {
        child?.stdin?.end();
        handOver({ kind: stop!, steps });
      }, 150);
    } else {
      for (const text of options.takeUserMessages()) say(text);
      options.onWaiting();
    }
    return outcome;
  };

  const server = await serveTools(options.tools.definitions, (name, input) => {
    const next = queue.then(() => runTool(name, input));
    queue = next.catch(() => undefined);
    return next;
  });

  // An own empty folder, so nothing of a project or of the user's files is read.
  const workDir = path.join(os.tmpdir(), 'applypilot-agent');
  await fs.mkdir(workDir, { recursive: true });
  const mcpConfig = {
    mcpServers: {
      [SERVER_NAME]: { type: 'http', url: server.url, headers: { Authorization: 'Bearer ${APPLYPILOT_TOOL_TOKEN}' } },
    },
  };
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--system-prompt', options.system,
    '--tools', '',
    '--strict-mcp-config',
    '--mcp-config', JSON.stringify(mcpConfig),
    '--allowedTools', `mcp__${SERVER_NAME}`,
    '--permission-mode', 'dontAsk',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--no-chrome',
    '--model', conversation.model,
    '--max-turns', String(options.maxSteps ?? MAX_TURNS),
    ...(conversation.sessionId ? ['--resume', conversation.sessionId] : []),
  ];

  options.onWaiting();
  const started = spawn(program, args, {
    cwd: workDir,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: programEnv({
      APPLYPILOT_TOOL_TOKEN: server.token,
      ENABLE_TOOL_SEARCH: 'false',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      MCP_TOOL_TIMEOUT: '600000',
    }),
  });
  child = started;
  started.stdin.on('error', () => undefined);

  let lastResult: StreamLine | null = null;
  let errorKind = '';
  let errorText = '';
  /** Why the program is trying again right now. */
  let retrying = '';
  started.stderr.on('data', (chunk: Buffer) => {
    errorText = `${errorText}${chunk.toString('utf8')}`.slice(-1500);
  });
  readline.createInterface({ input: started.stdout }).on('line', (raw) => {
    let line: StreamLine;
    try {
      line = JSON.parse(raw) as StreamLine;
    } catch {
      return;
    }
    if (line.type === 'assistant' && line.message) {
      if (line.error) {
        errorKind = line.error;
        return;
      }
      retrying = '';
      steps += 1;
      const usage = line.message.usage;
      if (usage) {
        conversation.contextTokens =
          (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
      }
      if (stop || failure || signal.aborted) return;
      for (const block of line.message.content ?? []) {
        if (block.type === 'thinking' && block.thinking?.trim()) options.onThinking(block.thinking.trim());
        if (block.type === 'text' && block.text?.trim()) options.onText(block.text.trim());
      }
    } else if (line.type === 'result') {
      lastResult = line;
      if (line.session_id && !line.is_error) conversation.sessionId = line.session_id;
      const late = stop || failure || signal.aborted ? [] : options.takeUserMessages();
      if (late.length > 0) say(late.join('\n\n'));
      else started.stdin.end();
    } else if (line.type === 'system' && line.subtype === 'api_retry') {
      retrying = line.error ?? '';
      // A refused sign-in does not get better by waiting; the program would try for minutes.
      if (/^(?:authentication_failed|oauth_org_not_allowed)$/.test(retrying) && (line.attempt ?? 0) >= 2 && !stop && !failure) {
        failure = explain(retrying, '');
        started.kill();
      }
    } else if (line.type === 'system' && line.subtype === 'init' && line.session_id && !errorKind) {
      // Known from the start, so a stopped task can be continued.
      pendingSession = line.session_id;
    }
  });
  let pendingSession: string | undefined;

  const exited = new Promise<void>((resolve) => {
    started.once('error', (error) => {
      errorText = error.message;
      resolve();
    });
    started.once('close', () => resolve());
  }).finally(() => server.close());

  const onAbort = () => {
    started.kill();
    handOver({ kind: 'stopped', steps });
  };
  signal.addEventListener('abort', onAbort, { once: true });
  const deadline = setTimeout(() => {
    failure = retrying
      ? explain(retrying, '')
      : 'This task is taking very long, so I stopped to let you look. Write "go on" if I should continue.';
    started.kill();
  }, (options.maxMinutes ?? MAX_MINUTES) * 60_000);

  const opening = conversation.messages.at(-1)?.content;
  say(typeof opening === 'string' ? opening : JSON.stringify(opening));
  if (signal.aborted) onAbort();

  const finished = exited.then((): ClaudeLoopEnd => {
    if (steps > 0) conversation.sessionId ??= pendingSession;
    if (signal.aborted) return { kind: 'stopped', steps };
    if (stop) return { kind: stop, steps };
    if (failure) return failed(failure);
    const result = lastResult;
    if (result && !result.is_error && !errorKind) return { kind: 'answered', steps };
    if (result?.subtype === 'error_max_turns') {
      return failed('This task is taking very long, so I stopped to let you look. Write "go on" if I should continue.');
    }
    return failed(explain(errorKind, result?.result || errorText));
  });

  const end = await Promise.race([handedOver, finished]);
  clearTimeout(deadline);
  signal.removeEventListener('abort', onAbort);
  // The next message waits until the program has saved this conversation.
  const tooLong = setTimeout(() => started.kill(), SETTLE_MS);
  conversation.settling = finished.then(() => clearTimeout(tooLong));
  return end;
}

/** Asks Claude one tiny question. The program calls itself signed in even with a token that no longer works. */
export async function tryClaudeCode(model: string): Promise<string | null> {
  const end = await runClaudeCodeLoop({
    apiKey: '',
    baseUrl: '',
    system: 'This is a connection check. Reply with: ok',
    conversation: { model, messages: [{ role: 'user', content: 'ok?' }], contextTokens: 0 },
    tools: { definitions: [], run: async () => ({ content: 'There are no tools.', isError: true }) },
    signal: new AbortController().signal,
    takeUserMessages: () => [],
    onThinking: () => undefined,
    onText: () => undefined,
    onWaiting: () => undefined,
    maxSteps: 1,
    maxMinutes: 0.75,
  });
  return end.kind === 'failed' ? end.message : null;
}
