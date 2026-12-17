import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DataStoreService } from '../services/data-store.service.js';
import type { AuthUser } from '../types.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export function extractBearerToken(req: FastifyRequest): string {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const query = req.query as Record<string, unknown> | undefined;
  if (query && typeof query.token === 'string' && query.token.trim()) {
    return query.token.trim();
  }
  return '';
}

export function createAuthGuard(store: DataStoreService) {
  return async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const token = extractBearerToken(req);
    const user = await store.verifyToken(token);
    if (!user) {
      reply.code(401).send({ error: 'Unauthorized. Please sign in.' });
      return;
    }
    req.authUser = user;
  };
}
