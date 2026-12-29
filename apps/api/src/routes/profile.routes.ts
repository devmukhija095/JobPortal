import type { FastifyInstance } from 'fastify';
import path from 'node:path';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import type { DataStoreService } from '../services/data-store.service.js';
import { analyzeAndApplyResume } from '../services/resume-parser.service.js';
import { ProfileUpdateSchema } from '../types.js';

const ALLOWED_RESUME_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.txt']);

export function registerProfileRoutes(app: FastifyInstance, store: DataStoreService): void {
  const requireAuth = createAuthGuard(store);

  app.get('/api/profile', { preHandler: [requireAuth] }, async (req) => {
    const profile = await store.getProfile(req.authUser!);
    return { profile };
  });

  app.put('/api/profile', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = ProfileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid profile details',
        issues: parsed.error.flatten().fieldErrors,
      });
    }
    const profile = await store.upsertProfile(req.authUser!, parsed.data);
    return { profile };
  });

  app.post('/api/profile/resume', { preHandler: [requireAuth] }, async (req, reply) => {
    const file = await req.file();
    if (!file) {
      return reply.code(400).send({ error: 'Attach a resume file (.pdf, .doc, .docx, or .txt).' });
    }

    const ext = path.extname(file.filename || '').toLowerCase();
    if (!ALLOWED_RESUME_EXTENSIONS.has(ext)) {
      return reply.code(400).send({
        error: 'Unsupported file type. Upload a PDF, DOC, DOCX, or TXT resume.',
      });
    }

    const buffer = await file.toBuffer();
    if (buffer.length === 0) {
      return reply.code(400).send({ error: 'Uploaded resume file is empty.' });
    }

    await store.saveResume(req.authUser!, {
      filename: file.filename,
      mimeType: file.mimetype || 'application/octet-stream',
      buffer,
    });

    const analyzed = await analyzeAndApplyResume({
      store,
      user: req.authUser!,
      buffer,
      filename: file.filename,
      mimeType: file.mimetype || 'application/octet-stream',
    });

    return {
      profile: analyzed.profile,
      extractedFields: analyzed.extractedFields,
      usedAiProvider: analyzed.usedAiProvider,
      extractionConfidence: analyzed.extractionConfidence,
      kept: analyzed.kept,
      pleaseCheck: analyzed.pleaseCheck,
      noText: analyzed.noText,
    };
  });

  app.post('/api/profile/resume/analyze', { preHandler: [requireAuth] }, async (req, reply) => {
    const existing = await store.readResumeBuffer(req.authUser!);
    if (!existing) {
      return reply.code(404).send({ error: 'Upload a resume first so ApplyPilot can analyze it.' });
    }
    const analyzed = await analyzeAndApplyResume({
      store,
      user: req.authUser!,
      buffer: existing.buffer,
      filename: existing.filename,
      mimeType: existing.mimeType,
    });
    return {
      profile: analyzed.profile,
      extractedFields: analyzed.extractedFields,
      usedAiProvider: analyzed.usedAiProvider,
      extractionConfidence: analyzed.extractionConfidence,
      kept: analyzed.kept,
      pleaseCheck: analyzed.pleaseCheck,
      noText: analyzed.noText,
    };
  });

  app.get('/api/profile/resume/download', { preHandler: [requireAuth] }, async (req, reply) => {
    const result = await store.readResumeBuffer(req.authUser!);
    if (!result) {
      return reply.code(404).send({ error: 'No resume uploaded yet.' });
    }
    reply.header('Content-Type', result.mimeType);
    reply.header('Content-Disposition', `attachment; filename="${result.filename}"`);
    return reply.send(result.buffer);
  });
}
