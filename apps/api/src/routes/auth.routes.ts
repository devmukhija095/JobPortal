import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import type { DataStoreService } from '../services/data-store.service.js';

const AuthPayloadSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6).max(128),
});

export function registerAuthRoutes(app: FastifyInstance, store: DataStoreService): void {
  const requireAuth = createAuthGuard(store);

  app.post('/api/auth/signup', async (req, reply) => {
    const parsed = AuthPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Enter a valid email and a password of at least 6 characters.' });
    }
    try {
      const result = await store.signUp(parsed.data.email, parsed.data.password);
      return reply.code(201).send(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign up failed';
      return reply.code(400).send({ error: msg });
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = AuthPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Valid email and password are required.' });
    }
    try {
      const user = await store.login(parsed.data.email, parsed.data.password);
      return reply.send({ user });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid credentials';
      return reply.code(401).send({ error: msg });
    }
  });

  app.get('/api/auth/me', { preHandler: [requireAuth] }, async (req) => ({
    user: {
      id: req.authUser!.id,
      email: req.authUser!.email,
    },
    storageMode: store.mode,
  }));
}
