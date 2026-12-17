import type { FastifyInstance } from 'fastify';
import type { DataStoreService } from '../services/data-store.service.js';

export function registerHealthRoutes(app: FastifyInstance, store: DataStoreService): void {
  app.get('/api/health', async () => ({
    status: 'ok',
    storageMode: store.mode,
    timestamp: new Date().toISOString(),
  }));
}
