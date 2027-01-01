import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ALLOWED_WEB_ORIGINS, REPO_ROOT } from './config/env.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerHealthRoutes } from './routes/health.routes.js';
import { registerJobRoutes } from './routes/jobs.routes.js';
import { registerPlatformRoutes } from './routes/platforms.routes.js';
import { registerProfileRoutes } from './routes/profile.routes.js';
import { registerAgentRoutes } from './routes/agent.routes.js';
import { registerCommandsRoutes } from './routes/commands.routes.js';
import { registerOutreachRoutes } from './routes/outreach.routes.js';
import { registerDashboardRoutes } from './routes/dashboard.routes.js';
import { registerPowerRoutes } from './routes/power.routes.js';
import { formatHelpText, parseCrewCommand } from './agent/commands.js';
import { AutomationSchedulerService } from './services/automation-scheduler.service.js';
import { BrowserAgentService } from './services/browser-agent.service.js';
import { CommandOrchestratorService, formatCommandReport } from './services/command-orchestrator.service.js';
import { DataStoreService } from './services/data-store.service.js';
import type { MailTransportFactory } from './services/email-outreach.service.js';
import type { MxResolver } from './services/email-safety.service.js';
import type { ImapClientFactory } from './services/imap-sync.service.js';
import type { PgPoolLike } from './services/postgres-store.service.js';
import { PlaywrightRunnerService } from './services/playwright-runner.service.js';

function normalizeHost(raw: unknown): string {
  return String(raw ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:(80|443)$/, '');
}

function isAllowedCorsOrigin(originHeader: string, requestHost: string): boolean {
  const normalizedOrigin = originHeader.replace(/\/+$/, '');
  if (!normalizedOrigin) return false;
  if (
    ALLOWED_WEB_ORIGINS.has(normalizedOrigin) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin)
  ) {
    return true;
  }
  try {
    const originHost = normalizeHost(new URL(normalizedOrigin).host);
    return Boolean(originHost && requestHost && originHost === requestHost);
  } catch {
    return false;
  }
}

export interface BuildAppOptions {
  logger?: boolean;
  dataDir?: string;
  databaseUrl?: string;
  pgPool?: PgPoolLike;
  webDistDir?: string;
  mailTransportFactory?: MailTransportFactory;
  imapClientFactory?: ImapClientFactory;
  fetchFn?: typeof fetch;
  mxResolver?: MxResolver;
  enableScheduler?: boolean;
  now?: () => Date;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<{
  app: FastifyInstance;
  store: DataStoreService;
  runner: PlaywrightRunnerService;
  agent: BrowserAgentService;
  commands: CommandOrchestratorService;
  scheduler: AutomationSchedulerService;
}> {
  const app = Fastify({ logger: options.logger ?? true });
  const store = new DataStoreService({
    dataDir: options.dataDir,
    databaseUrl: options.databaseUrl,
    pgPool: options.pgPool,
  });
  await store.init();
  const runner = new PlaywrightRunnerService(store);
  const agent = new BrowserAgentService(store);
  const commands = new CommandOrchestratorService(store, agent);
  const scheduler = new AutomationSchedulerService(store, agent, {
    mailTransportFactory: options.mailTransportFactory,
    imapClientFactory: options.imapClientFactory,
    fetchFn: options.fetchFn,
    mxResolver: options.mxResolver,
    now: options.now,
  });

  agent.onHumanCheckDone = (user, platform) => scheduler.resumeSiteSearch(user, platform);
  agent.onCrewCommand = async (user, platform, raw) => {
    const cmd = parseCrewCommand(raw, platform);
    if (!cmd) return `Unrecognized command "${raw}". Try /help.`;
    if (cmd.kind === 'help') return formatHelpText();
    if (cmd.kind === 'status') {
      const st = await commands.getStatus(user.id);
      const activeLine = st.activePlatform ? ` Active: ${st.activePlatform}.` : '';
      return `Status: ${st.state}.${activeLine} ${st.summary}`;
    }
    if (cmd.kind === 'stop') {
      const res = await commands.stop(user);
      return res.message;
    }
    if (cmd.kind === 'report') {
      const reports = await commands.listReports(user.id, 20);
      const selected =
        cmd.reportId === 'latest'
          ? reports[0] ?? null
          : reports.find((r) => r.id === cmd.reportId) ?? null;
      return formatCommandReport(selected);
    }
    const started = await commands.start(user, cmd, platform);
    return started.message;
  };

  await app.register(websocket);

  await app.register(cors, {
    delegator: (req, cb) => {
      const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      if (!originHeader) {
        cb(null, { origin: false });
        return;
      }
      const requestHost = normalizeHost(req.headers['x-forwarded-host'] || req.headers.host);
      const allowed = isAllowedCorsOrigin(originHeader, requestHost);
      cb(null, { origin: allowed, credentials: allowed });
    },
  });

  await app.register(multipart, {
    limits: {
      fileSize: 5 * 1024 * 1024,
      files: 1,
    },
  });

  registerHealthRoutes(app, store);
  registerAuthRoutes(app, store);
  registerProfileRoutes(app, store);
  registerPlatformRoutes(app, store, runner, {
    now: options.now,
    resumeSiteSearch: (user, platform) => scheduler.resumeSiteSearch(user, platform),
  });
  registerJobRoutes(app, store);
  registerAgentRoutes(app, store, agent);
  registerCommandsRoutes(app, store, commands);
  registerOutreachRoutes(app, store, agent, {
    mailTransportFactory: options.mailTransportFactory,
    imapClientFactory: options.imapClientFactory,
    mxResolver: options.mxResolver,
    fetchFn: options.fetchFn,
  });
  registerDashboardRoutes(app, store, scheduler);
  registerPowerRoutes(app, store, scheduler, {
    mailTransportFactory: options.mailTransportFactory,
    imapClientFactory: options.imapClientFactory,
    fetchFn: options.fetchFn,
    mxResolver: options.mxResolver,
  });

  if (options.enableScheduler) {
    // Manual Scan / Run & Apply only; background daily timer disabled by product simplification.
  }

  const webDistDir = options.webDistDir ?? path.join(REPO_ROOT, 'apps', 'web', 'dist');
  if (existsSync(path.join(webDistDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
    });

    app.setNotFoundHandler((req, reply) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (reqPath === '/api' || reqPath.startsWith('/api/') || reqPath.startsWith('/assets/')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  app.addHook('onClose', async () => {
    scheduler.stop();
  });

  app.addHook('onClose', async () => {
    await agent.closeAll();
  });

  app.addHook('onClose', async () => {
    await runner.closeAll();
  });

  app.addHook('onClose', async () => {
    await store.close();
  });

  return { app, store, runner, agent, commands, scheduler };
}
