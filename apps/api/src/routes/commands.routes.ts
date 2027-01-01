import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { COMMAND_CATALOG, formatHelpText, parseCrewCommand } from '../agent/commands.js';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import { formatCommandReport, type CommandOrchestratorService } from '../services/command-orchestrator.service.js';
import type { DataStoreService } from '../services/data-store.service.js';
import { PLATFORM_IDS, PlatformSchema } from '../types.js';

const RunCommandSchema = z.object({
  command: z.string().trim().min(1).max(200),
  platform: PlatformSchema.optional(),
});

export function registerCommandsRoutes(
  app: FastifyInstance,
  store: DataStoreService,
  orchestrator: CommandOrchestratorService,
): void {
  const requireAuth = createAuthGuard(store);

  app.get('/api/commands', { preHandler: [requireAuth] }, async (req) => {
    const connections = await store.getPlatforms(req.authUser!);
    const savedMap = new Map(connections.map((c) => [c.platform, c.sessionSaved]));
    return {
      commands: COMMAND_CATALOG,
      platforms: PLATFORM_IDS.map((id) => ({
        platform: id,
        sessionSaved: Boolean(savedMap.get(id)),
        profileCommand: `/profile ${id}`,
        applyCommand: `/apply ${id} 5`,
      })),
    };
  });

  app.get('/api/commands/status', { preHandler: [requireAuth] }, async (req) => {
    return orchestrator.getStatus(req.authUser!.id);
  });

  app.get('/api/commands/reports', { preHandler: [requireAuth] }, async (req) => {
    const reports = await orchestrator.listReports(req.authUser!.id, 20);
    return { reports };
  });

  app.post('/api/commands/stop', { preHandler: [requireAuth] }, async (req) => {
    return orchestrator.stop(req.authUser!);
  });

  app.post('/api/commands/run', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsedBody = RunCommandSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      return reply.code(400).send({ error: 'Enter a command like /help, /profile all, or /apply simplyhired 5.' });
    }
    const raw = parsedBody.data.command.startsWith('/')
      ? parsedBody.data.command
      : `/${parsedBody.data.command}`;
    const cmd = parseCrewCommand(raw, parsedBody.data.platform);
    if (!cmd) {
      return reply.code(400).send({
        error: `Unrecognized command "${parsedBody.data.command}". Try /help.`,
      });
    }

    if (cmd.kind === 'help') {
      return { ok: true, kind: 'help', message: formatHelpText(), commands: COMMAND_CATALOG };
    }
    if (cmd.kind === 'status') {
      const status = await orchestrator.getStatus(req.authUser!.id);
      return { ok: true, kind: 'status', message: status.summary, status };
    }
    if (cmd.kind === 'stop') {
      const res = await orchestrator.stop(req.authUser!);
      return { ok: true, kind: 'stop', ...res };
    }
    if (cmd.kind === 'report') {
      const reports = await orchestrator.listReports(req.authUser!.id, 20);
      const selected =
        cmd.reportId === 'latest'
          ? reports[0] ?? null
          : reports.find((r) => r.id === cmd.reportId) ?? null;
      return {
        ok: true,
        kind: 'report',
        message: formatCommandReport(selected),
        report: selected,
        reports,
      };
    }

    const started = await orchestrator.start(req.authUser!, cmd, parsedBody.data.platform);
    if (started.status === 'busy') {
      return reply.code(409).send({ error: started.message, run: started.run });
    }
    return reply.code(202).send({ ok: true, kind: cmd.kind, ...started });
  });
}
