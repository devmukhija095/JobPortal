import type { FastifyInstance } from 'fastify';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import type { DataStoreService } from '../services/data-store.service.js';
import type { PlaywrightRunnerService } from '../services/playwright-runner.service.js';

/**
 * Legacy runner start/resume/skip/stop/events controls were removed in favor of
 * the unified live BrowserAgentService (`/api/agent/*`). Only read-only run
 * history status remains here; job search and login live in `/api/platforms/*`.
 */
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
}
