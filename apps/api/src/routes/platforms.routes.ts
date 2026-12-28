import type { FastifyInstance } from 'fastify';
import { fitToSave } from '../services/found-jobs.js';
import type { AuthUser, JobOpening, PlatformName } from '../types.js';
import { z } from 'zod';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import type { DataStoreService } from '../services/data-store.service.js';
import { getPlatformAdapter } from '../services/platform-registry.js';
import type { PlaywrightRunnerService } from '../services/playwright-runner.service.js';
import {
  clearSiteBackoff,
  listActiveSiteBackoffs,
  type SiteBackoffEntry,
} from '../services/site-backoff.service.js';
import { PLATFORM_IDS, PlatformSchema } from '../types.js';

const SearchJobsSchema = z.object({
  query: z.string().trim().min(1).max(120),
  location: z.string().trim().max(120).optional(),
  maxResults: z.coerce.number().int().min(1).max(30).optional(),
  autoQueue: z.boolean().optional(),
});

function serializePlatformSummary(
  connections: Awaited<ReturnType<DataStoreService['getPlatforms']>>,
  jobs: Awaited<ReturnType<DataStoreService['listJobs']>>,
  backoffs: SiteBackoffEntry[] = [],
) {
  const backoffByPlatform = new Map(backoffs.map((b) => [b.platform, b]));
  return connections.map((conn) => {
    const adapter = getPlatformAdapter(conn.platform);
    const platformJobs = jobs.filter((j) => j.platform === conn.platform);
    return {
      ...conn,
      backoff: backoffByPlatform.get(conn.platform) ?? null,
      meta: {
        name: adapter.name,
        domain: adapter.domain,
        category: adapter.category,
        categoryLabel: adapter.categoryLabel,
        tagline: adapter.tagline,
        outreachNote: adapter.outreachNote,
        baseUrl: adapter.baseUrl,
        loginUrl: adapter.loginUrl,
        sampleJobUrl: adapter.sampleJobUrl,
        supportsSearch: adapter.supportsSearch,
        supportsLogin: adapter.supportsLogin,
      },
      counts: {
        total: platformJobs.length,
        queued: platformJobs.filter((j) => j.status === 'queued').length,
        applied: platformJobs.filter((j) => j.status === 'applied').length,
        waitingHuman: platformJobs.filter((j) =>
          ['waiting_captcha', 'waiting_login', 'waiting_review'].includes(j.status),
        ).length,
      },
    };
  });
}

export function registerPlatformRoutes(
  app: FastifyInstance,
  store: DataStoreService,
  runner: PlaywrightRunnerService,
  options: {
    now?: () => Date;
    /** Searches a site again after its human check is done. False when that site was not waiting. */
    resumeSiteSearch?: (user: AuthUser, platform: PlatformName) => Promise<boolean>;
  } = {},
): void {
  const requireAuth = createAuthGuard(store);
  const now = () => options.now?.() ?? new Date();

  app.get('/api/platforms', { preHandler: [requireAuth] }, async (req) => {
    const [connections, jobs, backoffs] = await Promise.all([
      store.getPlatforms(req.authUser!),
      store.listJobs(req.authUser!),
      listActiveSiteBackoffs(store, req.authUser!.id, now()),
    ]);
    return { platforms: serializePlatformSummary(connections, jobs, backoffs) };
  });

  app.post('/api/platforms/:platform/clear-backoff', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform?: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({
        error: `Unsupported platform. Supported: ${PLATFORM_IDS.join(', ')}.`,
      });
    }
    await clearSiteBackoff(store, req.authUser!.id, parsedPlatform.data);
    const [connections, jobs, backoffs] = await Promise.all([
      store.getPlatforms(req.authUser!),
      store.listJobs(req.authUser!),
      listActiveSiteBackoffs(store, req.authUser!.id, now()),
    ]);
    return { cleared: true, platforms: serializePlatformSummary(connections, jobs, backoffs) };
  });

  app.post('/api/platforms/:platform/resume-search', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform?: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({ error: `Unsupported platform. Supported: ${PLATFORM_IDS.join(', ')}.` });
    }
    const user = req.authUser!;
    const resumed = (await options.resumeSiteSearch?.(user, parsedPlatform.data)) ?? false;
    const [connections, jobs, backoffs] = await Promise.all([
      store.getPlatforms(user),
      store.listJobs(user),
      listActiveSiteBackoffs(store, user.id, now()),
    ]);
    return { resumed, platforms: serializePlatformSummary(connections, jobs, backoffs) };
  });

  app.post('/api/platforms/:platform/select', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform?: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({
        error: `Unsupported platform. Supported: ${PLATFORM_IDS.join(', ')}.`,
      });
    }
    const [connections, jobs] = await Promise.all([
      store.upsertPlatformConnection(req.authUser!, parsedPlatform.data, { isSelected: true }),
      store.listJobs(req.authUser!),
    ]);
    return { selected: parsedPlatform.data, platforms: serializePlatformSummary(connections, jobs) };
  });

  app.post('/api/platforms/:platform/open-login', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform?: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({
        error: `Unsupported platform. Supported: ${PLATFORM_IDS.join(', ')}.`,
      });
    }
    const adapter = getPlatformAdapter(parsedPlatform.data);
    if (!adapter.supportsLogin) {
      return reply.code(400).send({
        error: `${adapter.name} pages usually do not require a single shared login. Add direct career URLs in the workspace.`,
      });
    }
    try {
      const result = await runner.openPortalLogin(req.authUser!, parsedPlatform.data);
      return {
        opened: true,
        platform: parsedPlatform.data,
        url: result.url,
        message: 'Sign in inside the visible browser window, then click "Save Portal Session".',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to open browser login window';
      return reply.code(500).send({ error: msg });
    }
  });

  app.post('/api/platforms/:platform/save-session', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform?: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({
        error: `Unsupported platform. Supported: ${PLATFORM_IDS.join(', ')}.`,
      });
    }
    const saved = await runner.savePortalLoginSession(req.authUser!, parsedPlatform.data);
    if (!saved) {
      return reply.code(404).send({
        error: 'No open login browser window found for this platform. Click "Open Portal Login" first.',
      });
    }
    const [connections, jobs] = await Promise.all([
      store.getPlatforms(req.authUser!),
      store.listJobs(req.authUser!),
    ]);
    return { saved: true, platforms: serializePlatformSummary(connections, jobs) };
  });

  app.post('/api/platforms/:platform/search-jobs', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedPlatform = PlatformSchema.safeParse((req.params as { platform?: string }).platform);
    if (!parsedPlatform.success) {
      return reply.code(400).send({
        error: `Unsupported platform. Supported: ${PLATFORM_IDS.join(', ')}.`,
      });
    }
    const parsedBody = SearchJobsSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return reply.code(400).send({ error: 'Provide a job search query (e.g. "React Developer").' });
    }

    try {
      const result = await runner.searchPortalJobs(req.authUser!, parsedPlatform.data, parsedBody.data);
      let imported: JobOpening[] = [];
      if (!result.blocked && result.jobs.length > 0 && parsedBody.data.autoQueue !== false) {
        imported = await store.createJobs(
          req.authUser!,
          result.jobs.map(({ snippet, fitVerdict, fitReason, ...j }) => ({
            ...j,
            ...fitToSave({ fitVerdict, fitReason }, snippet),
          })),
        );
      }
      return {
        blocked: result.blocked,
        message: result.message,
        droppedCount: result.droppedCount ?? 0,
        foundCount: result.jobs.length,
        importedCount: imported.length,
        toCheckCount: imported.filter((j) => j.status === 'saved').length,
        jobs: result.jobs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Job search failed';
      return reply.code(500).send({ error: msg });
    }
  });
}
