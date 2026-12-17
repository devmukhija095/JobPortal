import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import type { DataStoreService } from '../services/data-store.service.js';
import { normalizeTargetUrl } from '../services/browser-agent.service.js';
import { CreateJobSchema, JobStatusSchema, PlatformSchema, UpdateJobSchema } from '../types.js';

const ImportCsvSchema = z.object({
  platform: PlatformSchema,
  csvText: z.string().min(1).max(200_000),
});

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseJobsCsv(csvText: string): Array<{
  title: string;
  company: string;
  location: string;
  salary: string;
  recruiterContact: string;
  jobUrl: string;
  notes: string;
}> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstCells = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const hasHeader = firstCells.some((c) => ['url', 'job_url', 'joburl', 'title', 'role'].includes(c));

  const startIdx = hasHeader ? 1 : 0;
  const headers = hasHeader ? firstCells : ['title', 'company', 'location', 'url'];

  const findCol = (names: string[]) => headers.findIndex((h) => names.includes(h));
  const idxUrl = findCol(['url', 'job_url', 'joburl', 'link']);
  const idxTitle = findCol(['title', 'role', 'job_title', 'position']);
  const idxCompany = findCol(['company', 'organization', 'employer']);
  const idxLocation = findCol(['location', 'city']);
  const idxSalary = findCol(['salary', 'ctc', 'compensation']);
  const idxRecruiter = findCol(['recruiter', 'recruiter_contact', 'hiring_manager', 'contact']);
  const idxNotes = findCol(['notes', 'note']);

  const rows: Array<{
    title: string;
    company: string;
    location: string;
    salary: string;
    recruiterContact: string;
    jobUrl: string;
    notes: string;
  }> = [];

  for (let i = startIdx; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i]);
    const rawUrl = idxUrl >= 0 ? (cells[idxUrl] ?? '') : (cells.find((c) => /^https?:\/\//i.test(c)) ?? '');
    const safeUrl = normalizeTargetUrl(rawUrl);
    if (!safeUrl) continue;
    const title = (idxTitle >= 0 ? cells[idxTitle] : cells[0]) || 'Job Opening';
    rows.push({
      title,
      company: idxCompany >= 0 ? (cells[idxCompany] ?? '') : '',
      location: idxLocation >= 0 ? (cells[idxLocation] ?? '') : '',
      salary: idxSalary >= 0 ? (cells[idxSalary] ?? '') : '',
      recruiterContact: idxRecruiter >= 0 ? (cells[idxRecruiter] ?? '') : '',
      jobUrl: safeUrl,
      notes: idxNotes >= 0 ? (cells[idxNotes] ?? '') : '',
    });
  }
  return rows;
}

export function registerJobRoutes(app: FastifyInstance, store: DataStoreService): void {
  const requireAuth = createAuthGuard(store);

  app.get('/api/jobs', { preHandler: [requireAuth] }, async (req, reply) => {
    const query = req.query as { platform?: string; status?: string };
    const platform = query.platform ? PlatformSchema.safeParse(query.platform) : null;
    if (platform && !platform.success) {
      return reply.code(400).send({ error: 'Invalid platform filter.' });
    }
    const status = query.status ? JobStatusSchema.safeParse(query.status) : null;
    if (status && !status.success) {
      return reply.code(400).send({ error: 'Invalid status filter.' });
    }

    const jobs = await store.listJobs(req.authUser!, {
      platform: platform?.data,
      status: status?.data,
    });
    return { jobs };
  });

  app.post('/api/jobs', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CreateJobSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Provide a valid platform, job title, and job URL.',
        issues: parsed.error.flatten().fieldErrors,
      });
    }
    const safeUrl = normalizeTargetUrl(parsed.data.jobUrl);
    if (!safeUrl) {
      return reply.code(400).send({
        error: 'Provide a valid http(s) job URL without embedded credentials or metadata addresses.',
      });
    }
    const created = await store.createJobs(req.authUser!, [{ ...parsed.data, jobUrl: safeUrl }]);
    if (created.length === 0) {
      return reply.code(409).send({ error: 'This job URL is already in your queue for this platform.' });
    }
    return reply.code(201).send({ job: created[0] });
  });

  app.post('/api/jobs/import-csv', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = ImportCsvSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Provide platform and CSV content.' });
    }
    const rows = parseJobsCsv(parsed.data.csvText);
    if (rows.length === 0) {
      return reply.code(400).send({
        error: 'No valid rows with http(s) URLs found. Include a header like title,company,location,url.',
      });
    }
    const created = await store.createJobs(
      req.authUser!,
      rows.map((r) => ({
        platform: parsed.data.platform,
        ...r,
        status: 'queued' as const,
      })),
    );
    return reply.code(201).send({
      parsedCount: rows.length,
      importedCount: created.length,
      jobs: created,
    });
  });

  app.patch('/api/jobs/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateJobSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid job update payload.' });
    }
    const updated = await store.updateJob(req.authUser!, id, parsed.data);
    if (!updated) {
      return reply.code(404).send({ error: 'Job not found.' });
    }
    return { job: updated };
  });

  app.delete('/api/jobs/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = await store.deleteJob(req.authUser!, id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Job not found.' });
    }
    return { deleted: true };
  });
}
