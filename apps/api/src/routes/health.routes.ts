import type { FastifyInstance } from 'fastify';
import { env, hasDesktopDisplay } from '../config/env.js';
import type { DataStoreService } from '../services/data-store.service.js';

export function registerHealthRoutes(app: FastifyInstance, store: DataStoreService): void {
  app.get('/api/health', async () => ({
    status: 'ok',
    storageMode: store.mode,
    capabilities: {
      externalPopout: hasDesktopDisplay(),
      maxParallelJobs: env.MAX_PARALLEL_JOBS,
    },
    timestamp: new Date().toISOString(),
  }));
}
