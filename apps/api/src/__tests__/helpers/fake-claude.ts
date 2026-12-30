import assert from 'node:assert/strict';
import http from 'node:http';

export type Block = Record<string, unknown>;
export interface Reply {
  content: Block[];
  stop?: string;
  status?: number;
  hang?: boolean;
}
export interface ClaudeRequest {
  messages: Array<{ role: string; content: string | Block[] }>;
  [key: string]: unknown;
}

let callCount = 0;
export const use = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `tool_${++callCount}`, name, input });
export const say = (text: string): Block => ({ type: 'text', text });
export const think = (thinking: string): Block => ({ type: 'thinking', thinking, signature: `sig-${++callCount}` });

export function listen(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

/** Stands in for Claude: answers each request with what the script returns, in the same stream format. */
export async function fakeClaude(script: (request: ClaudeRequest, index: number) => Reply | Promise<Reply>) {
  const requests: ClaudeRequest[] = [];
  const headers: http.IncomingHttpHeaders[] = [];
  const server = await listen((req, res) => {
    // The Claude Code program also asks whether the server is there and counts words.
    if (req.method !== 'POST' || !req.url!.startsWith('/v1/messages') || req.url!.includes('count_tokens')) {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}');
      return;
    }
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', async () => {
      const request = JSON.parse(raw) as ClaudeRequest;
      requests.push(request);
      headers.push(req.headers);
      let reply: Reply;
      try {
        reply = await script(request, requests.length - 1);
      } catch (error) {
        reply = { content: [say(`script failed: ${String(error)}`)] };
      }
      if (reply.hang) return;
      if (reply.status) {
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid key' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (type: string, data: Block) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      send('message_start', {
        message: { id: 'msg', type: 'message', role: 'assistant', model: request.model, content: [], stop_reason: null, stop_sequence: null, usage },
      });
      reply.content.forEach((block, index) => {
        if (block.type === 'tool_use') {
          send('content_block_start', { index, content_block: { ...block, input: {} } });
          send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
        } else if (block.type === 'thinking') {
          send('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } });
          send('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: block.thinking } });
          send('content_block_delta', { index, delta: { type: 'signature_delta', signature: block.signature } });
        } else {
          send('content_block_start', { index, content_block: { type: 'text', text: '' } });
          send('content_block_delta', { index, delta: { type: 'text_delta', text: block.text } });
        }
        send('content_block_stop', { index });
      });
      const stop = reply.stop ?? (reply.content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn');
      send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } });
      send('message_stop', {});
      res.end();
    });
  });
  return { ...server, requests, headers };
}

/** The history may only grow, or Claude rejects its own earlier thinking. */
export function assertOnlyGrows(requests: ClaudeRequest[]) {
  for (let i = 1; i < requests.length; i++) {
    const before = requests[i - 1]!.messages;
    assert.deepEqual(requests[i]!.messages.slice(0, before.length), before, `request ${i} changed the history`);
    assert.deepEqual(requests[i]!.system, requests[0]!.system);
    assert.deepEqual(requests[i]!.tools, requests[0]!.tools);
  }
}

export function lastText(request: ClaudeRequest): string {
  const { content } = request.messages.at(-1)!;
  if (typeof content === 'string') return content;
  return content
    .map((b) => (b.type === 'tool_result' ? (typeof b.content === 'string' ? b.content : JSON.stringify(b.content)) : String(b.text ?? '')))
    .join('\n');
}

export function elementNumber(text: string, name: RegExp): number {
  const line = text.split('\n').find((l) => /^\[\d+\]/.test(l) && name.test(l));
  if (!line) throw new Error(`no element ${name} in:\n${text.slice(-1500)}`);
  return Number(line.match(/^\[(\d+)\]/)![1]);
}

export async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean, what: string, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  let value = await read();
  while (!ok(value)) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}: ${JSON.stringify({ ...(value as object), latestFrame: "" }).slice(-3500)}`);
    await new Promise((r) => setTimeout(r, 80));
    value = await read();
  }
  return value;
}
