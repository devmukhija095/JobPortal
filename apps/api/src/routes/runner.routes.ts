import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import type { DataStoreService } from '../services/data-store.service.js';
import type { PlaywrightRunnerService } from '../services/playwright-runner.service.js';
import { PlatformSchema } from '../types.js';

const StartRunSchema = z.object({
  platform: PlatformSchema,
  jobIds: z.array(z.string().min(1)).min(1).max(100),
  pauseBeforeSubmit: z.boolean().optional(),
  delaySeconds: z.coerce.number().int().min(2).max(120).optional(),
});

export function registerRunnerRoutes(
  app: FastifyInstance,
  store: DataStoreService,
  runner: PlaywrightRunnerService,
): void {
  const requireAuth = createAuthGuard(store);

  app.get('/api/runner/status', { preHandler: [requireAuth] }, async (req) => {
    const snapshot = runner.getSnapshot(req.authUser!.id);
    const history = await store.listRecentRuns(req.authUser!, 10);
    return { ...snapshot, history };
  });

  app.get('/api/runner/events', { preHandler: [requireAuth] }, async (req, reply) => {
    const userId = req.authUser!.id;
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });

    const sendSnapshot = (snapshot: ReturnType<PlaywrightRunnerService['getSnapshot']>) => {
      reply.raw.write(`event: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
    };

    sendSnapshot(runner.getSnapshot(userId));
    const unsubscribe = runner.subscribe(userId, sendSnapshot);
    const keepalive = setInterval(() => {
      reply.raw.write(': keepalive\n\n');
    }, 15_000);

    req.raw.on('close', () => {
      clearInterval(keepalive);
      unsubscribe();
    });
  });

  app.post('/api/runner/start', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = StartRunSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Select a platform and at least one job opening.' });
    }
    try {
      const snapshot = await runner.startRun(req.authUser!, parsed.data);
      return reply.code(202).send(snapshot);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start apply run';
      return reply.code(409).send({ error: msg });
    }
  });

  app.post('/api/runner/resume', { preHandler: [requireAuth] }, async (req, reply) => {
    const resumed = runner.resumeRun(req.authUser!.id);
    if (!resumed) {
      return reply.code(409).send({ error: 'No paused job awaiting confirmation right now.' });
    }
    return { resumed: true };
  });

  app.post('/api/runner/skip', { preHandler: [requireAuth] }, async (req, reply) => {
    const skipped = runner.skipCurrentJob(req.authUser!.id);
    if (!skipped) {
      return reply.code(409).send({ error: 'No paused job to skip right now.' });
    }
    return { skipped: true };
  });

  app.post('/api/runner/stop', { preHandler: [requireAuth] }, async (req) => {
    const stopped = await runner.stopRun(req.authUser!.id);
    return { stopped };
  });
}
