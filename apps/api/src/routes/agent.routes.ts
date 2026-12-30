import { claudeCodeStatus, NOT_INSTALLED, notSignedIn, tryClaudeCode } from '../agent/claude-code-loop.js';
import { claimClaudePlan, claudePlanOwner, isFromThisComputer, mayUseClaudePlan, releaseClaudePlan, serverPlan } from '../agent/claude-plan-owner.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createAuthGuard, extractBearerToken } from '../middleware/auth.middleware.js';
import {
  AGENT_PROVIDER_CATALOG,
  testAgentProviderConnection,
} from '../services/agent-llm.service.js';
import type { AgentStreamEvent, BrowserAgentService } from '../services/browser-agent.service.js';
import type { DataStoreService } from '../services/data-store.service.js';
import { CreateTrainedAnswerSchema, PlatformSchema, UpdateAgentConfigSchema } from '../types.js';

/**
 * One picture as bytes: a 4-byte length, that many bytes of JSON (size, address, title), then the JPEG.
 * It is a quarter smaller than base64 inside JSON and much cheaper for the browser to read.
 */
export function encodeBinaryFrame(frame: Extract<AgentStreamEvent, { type: 'frame' }>): Buffer {
  const { width, height, url, title } = frame;
  const meta = Buffer.from(JSON.stringify({ width, height, url, title }), 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(meta.length);
  return Buffer.concat([length, meta, Buffer.from(frame.data, 'base64')]);
}

const StartSchema = z.object({
  url: z.string().max(1000).optional(),
});

const ChatSchema = z.object({
  message: z.string().min(1).max(2000),
});

const RequirementsSchema = z.object({
  targetRole: z.string().max(120).optional(),
  location: z.string().max(120).optional(),
  minSalary: z.string().max(80).optional(),
  noticePeriod: z.string().max(80).optional(),
  workMode: z.string().max(60).optional(),
  autoFillProfile: z.boolean().optional(),
  pauseBeforeSubmit: z.boolean().optional(),
  maxJobsPerBatch: z.coerce.number().int().min(1).max(25).optional(),
  customNotes: z.string().max(1500).optional(),
});

const NavigateSchema = z.object({
  url: z.string().min(1).max(1000),
});

const HistorySchema = z.object({
  dir: z.enum(['back', 'forward', 'reload']),
});

const ApplyJobsSchema = z.object({
  jobIds: z.array(z.string().min(1)).min(1).max(50),
  pauseBeforeSubmit: z.boolean().optional(),
  delaySeconds: z.coerce.number().int().min(1).max(120).optional(),
});

const InputSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('mouse'),
    action: z.enum(['move', 'click', 'dblclick', 'down', 'up']),
    x: z.number(),
    y: z.number(),
    button: z.enum(['left', 'right']).optional(),
  }),
  z.object({
    type: z.literal('wheel'),
    deltaX: z.number(),
    deltaY: z.number(),
    x: z.number().optional(),
    y: z.number().optional(),
  }),
  z.object({
    type: z.literal('key'),
    action: z.enum(['press', 'type']),
    key: z.string().max(40).optional(),
    text: z.string().max(500).optional(),
  }),
]);

export function registerAgentRoutes(
  app: FastifyInstance,
  store: DataStoreService,
  agent: BrowserAgentService,
): void {
  const requireAuth = createAuthGuard(store);

  app.get('/api/agent/runs', { preHandler: [requireAuth] }, async (req) => {
    return { runs: agent.getActiveRuns(req.authUser!.id) };
  });

  /** The Claude plan is offered only to its owner: on their own computer, or on their own server. */
  const claudePlanFor = async (req: FastifyRequest, fresh = false) => {
    const owner = await claudePlanOwner(store.dataDir);
    const mine = serverPlan().on
      ? await mayUseClaudePlan(store.dataDir, req.authUser!)
      : isFromThisComputer(req) && (!owner || owner === req.authUser!.id);
    if (!mine) {
      return { available: false, installed: false, signedIn: false, usesKey: false };
    }
    return { available: true, ...(await claudeCodeStatus(fresh)) };
  };

  app.get('/api/agent/config', { preHandler: [requireAuth] }, async (req) => {
    const [config, claudePlan] = await Promise.all([store.getAgentConfigView(req.authUser!.id), claudePlanFor(req)]);
    return { config, providers: AGENT_PROVIDER_CATALOG, claudePlan };
  });

  app.put('/api/agent/config', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = UpdateAgentConfigSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid agent provider configuration.' });
    }
    const userId = req.authUser!.id;
    if (parsed.data.provider === 'claude_code') {
      const allowed = serverPlan().on
        ? await mayUseClaudePlan(store.dataDir, req.authUser!)
        : isFromThisComputer(req) && (await claimClaudePlan(store.dataDir, userId));
      if (!allowed) {
        return reply.code(403).send({
          error: 'The Claude plan can only be used by its owner.',
        });
      }
    } else {
      await releaseClaudePlan(store.dataDir, userId);
    }
    const config = await store.saveAgentConfig(userId, parsed.data);
    await agent.syncConfigForUser(req.authUser!.id);
    return { config, providers: AGENT_PROVIDER_CATALOG };
  });

  app.get('/api/agent/training', { preHandler: [requireAuth] }, async (req) => {
    const rules = await store.listTrainedAnswers(req.authUser!.id);
    return { rules };
  });

  app.post('/api/agent/training', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CreateTrainedAnswerSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Enter both a question keyword/phrase and an answer.' });
    }
    const rule = await store.upsertTrainedAnswer(req.authUser!.id, parsed.data);
    return { rule };
  });

  app.delete('/api/agent/training/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = await store.deleteTrainedAnswer(req.authUser!.id, id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Training rule not found' });
    }
    return { deleted: true };
  });

  app.post('/api/agent/config/test', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = UpdateAgentConfigSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid agent test configuration.' });
    }
    if (parsed.data.provider === 'claude_code') {
      const plan = await claudePlanFor(req, true);
      const model = parsed.data.model || 'opus';
      const startedAt = Date.now();
      const ready = plan.installed && plan.signedIn;
      const problem = ready ? await tryClaudeCode(model) : null;
      const ok = ready && !problem;
      const message = !plan.available
        ? 'The Claude plan can only be used by its owner.'
        : !plan.installed
          ? NOT_INSTALLED
          : !plan.signedIn
            ? notSignedIn()
            : problem
              ? problem
              : plan.usesKey
                ? 'Claude Code is signed in with an API key. Every use costs money there. To use your plan, sign in with your Claude account instead.'
                : 'Claude answered. Press "Save & activate", then write to the agent.';
      return { ok, provider: 'claude_code', model, latencyMs: Date.now() - startedAt, message };
    }
    const saved = await store.getDecryptedAgentConfig(req.authUser!.id);
    const effectiveKey = parsed.data.apiKey?.trim() || (parsed.data.provider === saved.provider ? saved.apiKey : '');
    const result = await testAgentProviderConnection({
      provider: parsed.data.provider,
      model: parsed.data.model ?? saved.model,
      baseUrl: parsed.data.baseUrl ?? saved.baseUrl,
      apiKey: effectiveKey,
    });
    return result;
  });

  app.get('/api/agent/:platform/ws', { websocket: true }, async (socket, req) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform?: string }).platform);
    if (!parsedPlatform.success) {
      socket.send(JSON.stringify({ type: 'error', error: 'Unknown platform' }));
      socket.close(1008, 'Unknown platform');
      return;
    }

    const token = extractBearerToken(req);
    const user = await store.verifyToken(token);
    if (!user) {
      socket.send(JSON.stringify({ type: 'error', error: 'Unauthorized' }));
      socket.close(1008, 'Unauthorized');
      return;
    }

    const platform = parsedPlatform.data;
    const query = req.query as Record<string, unknown> | undefined;
    const initialUrl = typeof query?.url === 'string' && query.url.trim() ? query.url.trim() : undefined;

    const binaryFrames = query?.frames === 'binary';

    const sendSafe = (payload: unknown) => {
      if (socket.readyState !== 1) return;
      socket.send(JSON.stringify(payload));
    };

    // Pictures: on a slow connection only the newest one waits, and it is always sent in the end.
    let waitingFrame: Extract<AgentStreamEvent, { type: 'frame' }> | null = null;
    let frameTimer: NodeJS.Timeout | null = null;
    const sendFrame = () => {
      frameTimer = null;
      if (!waitingFrame || socket.readyState !== 1) return;
      if (socket.bufferedAmount > 160 * 1024) {
        frameTimer = setTimeout(sendFrame, 25);
        return;
      }
      const frame = waitingFrame;
      waitingFrame = null;
      if (binaryFrames) {
        socket.send(encodeBinaryFrame(frame));
      } else {
        sendSafe(frame);
      }
    };

    // Status updates carry the whole chat, so a burst of them is sent as one: the newest.
    let waitingState: Extract<AgentStreamEvent, { type: 'state' }> | null = null;
    let stateTimer: NodeJS.Timeout | null = null;
    const sendState = () => {
      if (stateTimer) clearTimeout(stateTimer);
      stateTimer = null;
      if (waitingState) sendSafe(waitingState);
      waitingState = null;
    };

    let readySnapshotSent = false;
    const unsubscribe = agent.subscribe(user.id, platform, (event) => {
      if (!readySnapshotSent) return;
      if (event.type === 'frame') {
        waitingFrame = event;
        if (!frameTimer) sendFrame();
      } else if (event.type === 'state') {
        waitingState = event;
        stateTimer ??= setTimeout(sendState, 40);
      } else {
        sendSafe(event);
      }
    });

    socket.on('close', () => {
      if (frameTimer) clearTimeout(frameTimer);
      if (stateTimer) clearTimeout(stateTimer);
      unsubscribe();
    });

    const snapshot = await agent.ensureSession(user, platform, initialUrl, {
      waitForLoad: false,
    });
    readySnapshotSent = true;
    sendSafe({ type: 'snapshot', snapshot });

    socket.on('message', async (raw: { toString(): string }) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === 'ping') {
          sendSafe({ type: 'pong', ts: Date.now() });
        } else if (msg.type === 'mouse') {
          await agent.forwardMouse(user, platform, {
            action: (msg.action as 'move' | 'click' | 'dblclick' | 'down' | 'up') || 'click',
            x: Number(msg.x ?? 0),
            y: Number(msg.y ?? 0),
            button: msg.button === 'right' ? 'right' : 'left',
          });
        } else if (msg.type === 'wheel') {
          await agent.forwardWheel(user, platform, {
            deltaX: Number(msg.deltaX ?? 0),
            deltaY: Number(msg.deltaY ?? 0),
            x: typeof msg.x === 'number' ? msg.x : undefined,
            y: typeof msg.y === 'number' ? msg.y : undefined,
          });
        } else if (msg.type === 'key') {
          await agent.forwardKey(user, platform, {
            action: msg.action === 'type' ? 'type' : 'press',
            key: typeof msg.key === 'string' ? msg.key : undefined,
            text: typeof msg.text === 'string' ? msg.text : undefined,
          });
        } else if (msg.type === 'navigate' && typeof msg.url === 'string') {
          await agent.navigate(user, platform, msg.url);
        } else if (msg.type === 'history' && (msg.dir === 'back' || msg.dir === 'forward' || msg.dir === 'reload')) {
          await agent.historyAction(user, platform, msg.dir);
        } else if (msg.type === 'chat' && typeof msg.message === 'string') {
          // Run asynchronously so mouse/key/stop events remain responsive during multi-turn ReAct loops
          void agent.handleChat(user, platform, msg.message).catch((err) => {
            sendSafe({
              type: 'error',
              error: err instanceof Error ? err.message : 'Agent command failed',
            });
          });
        } else if (msg.type === 'update_requirements' && msg.requirements && typeof msg.requirements === 'object') {
          const parsedReq = RequirementsSchema.safeParse(msg.requirements);
          if (parsedReq.success) {
            await agent.updateRequirements(user, platform, parsedReq.data);
          }
        } else if (msg.type === 'continue') {
          await agent.continueAfterGate(user, platform);
        } else if (msg.type === 'skip_job') {
          await agent.skipQueuedJob(user, platform);
        } else if (msg.type === 'save_session') {
          await agent.saveSession(user, platform);
        } else if (msg.type === 'stop') {
          await agent.stopAgentWork(user, platform);
        }
      } catch (err) {
        sendSafe({
          type: 'error',
          error: err instanceof Error ? err.message : 'Invalid WebSocket payload',
        });
      }
    });
  });

  app.post('/api/agent/:platform/start', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsedBody = StartSchema.safeParse(req.body ?? {});
    const snapshot = await agent.ensureSession(
      req.authUser!,
      parsedPlatform.data,
      parsedBody.success ? parsedBody.data.url : undefined,
    );
    return { snapshot };
  });

  app.get('/api/agent/:platform/status', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const snapshot = agent.getSnapshot(req.authUser!.id, parsedPlatform.data);
    return { snapshot };
  });

  app.get('/api/agent/:platform/dom-map', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const domMap = await agent.getDomMap(req.authUser!, parsedPlatform.data);
    return domMap;
  });

  app.get('/api/agent/:platform/trace', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const trace = agent.getTrace(req.authUser!.id, parsedPlatform.data);
    return { trace };
  });

  app.delete('/api/agent/:platform/trace', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    agent.clearTrace(req.authUser!.id, parsedPlatform.data);
    return { cleared: true };
  });

  app.post('/api/agent/:platform/chat', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsed = ChatSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Please enter a message for the agent.' });
    }
    const snapshot = await agent.handleChat(req.authUser!, parsedPlatform.data, parsed.data.message);
    return { snapshot };
  });

  app.patch('/api/agent/:platform/requirements', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsed = RequirementsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid requirement settings' });
    }
    const snapshot = await agent.updateRequirements(req.authUser!, parsedPlatform.data, parsed.data);
    return { snapshot };
  });

  app.post('/api/agent/:platform/navigate', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsed = NavigateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Enter a valid URL' });
    }
    try {
      const snapshot = await agent.navigate(req.authUser!, parsedPlatform.data, parsed.data.url);
      return { snapshot };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid URL' });
    }
  });

  app.post('/api/agent/:platform/history', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsed = HistorySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid history action' });
    }
    const snapshot = await agent.historyAction(req.authUser!, parsedPlatform.data, parsed.data.dir);
    return { snapshot };
  });

  app.post('/api/agent/:platform/input', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsed = InputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid input event' });
    }
    const data = parsed.data;
    if (data.type === 'mouse') {
      await agent.forwardMouse(req.authUser!, parsedPlatform.data, data);
    } else if (data.type === 'wheel') {
      await agent.forwardWheel(req.authUser!, parsedPlatform.data, data);
    } else {
      await agent.forwardKey(req.authUser!, parsedPlatform.data, data);
    }
    return { ok: true };
  });

  app.post('/api/agent/:platform/save-session', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const snapshot = await agent.saveSession(req.authUser!, parsedPlatform.data);
    return { snapshot };
  });

  app.post('/api/agent/:platform/import-session', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsed = z.object({ rawCookies: z.string().min(3).max(500_000) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Paste exported cookies JSON or a raw Cookie header.' });
    }
    try {
      return await agent.importSessionCookies(req.authUser!, parsedPlatform.data, parsed.data.rawCookies);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Unable to import session cookies',
      });
    }
  });

  app.post('/api/agent/:platform/restart', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    try {
      const snapshot = await agent.restartSession(req.authUser!, parsedPlatform.data);
      return { snapshot };
    } catch (err) {
      req.log.error(err, 'Failed to restart agent session');
      return reply.code(503).send({
        error: err instanceof Error ? err.message : 'Unable to restart browser session',
      });
    }
  });

  app.post('/api/agent/:platform/apply-jobs', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsed = ApplyJobsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Select at least one job opening to run with Agent Studio.' });
    }
    try {
      const snapshot = await agent.applyQueueJobs(req.authUser!, parsedPlatform.data, parsed.data);
      return { snapshot };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Unable to start Agent Studio queue run',
      });
    }
  });

  app.post('/api/agent/:platform/continue', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    try {
      const snapshot = await agent.continueAfterGate(req.authUser!, parsedPlatform.data);
      return { snapshot };
    } catch (err) {
      req.log.error(err, 'Failed to continue agent session');
      return reply.code(503).send({
        error: err instanceof Error ? err.message : 'Unable to continue agent session',
      });
    }
  });

  app.post('/api/agent/:platform/skip', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    try {
      const snapshot = await agent.skipQueuedJob(req.authUser!, parsedPlatform.data);
      return { snapshot };
    } catch (err) {
      req.log.error(err, 'Failed to skip queued job');
      return reply.code(503).send({
        error: err instanceof Error ? err.message : 'Unable to skip queued job',
      });
    }
  });

  app.post('/api/agent/:platform/focus-job', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    const parsed = z.object({ jobId: z.string().min(1) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Valid jobId is required.' });
    }
    try {
      const snapshot = await agent.focusQueuedJob(req.authUser!, parsedPlatform.data, parsed.data.jobId);
      return { snapshot };
    } catch (err) {
      req.log.error(err, 'Failed to focus queued job tab');
      return reply.code(503).send({
        error: err instanceof Error ? err.message : 'Unable to switch to selected job tab',
      });
    }
  });

  app.post('/api/agent/:platform/stop', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    try {
      const snapshot = await agent.stopAgentWork(req.authUser!, parsedPlatform.data);
      return { snapshot };
    } catch (err) {
      req.log.error(err, 'Failed to stop agent work');
      return reply.code(503).send({
        error: err instanceof Error ? err.message : 'Unable to stop agent session',
      });
    }
  });

  app.post('/api/agent/:platform/popout', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    try {
      return await agent.popoutExternalWindow(req.authUser!, parsedPlatform.data);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Unable to launch external Chrome window',
      });
    }
  });

  app.delete('/api/agent/:platform', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: 'Unknown platform' });
    }
    await agent.closeSession(req.authUser!.id, parsedPlatform.data);
    return { closed: true };
  });
}
