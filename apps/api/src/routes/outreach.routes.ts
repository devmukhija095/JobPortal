import type { FastifyInstance } from 'fastify';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import type { BrowserAgentService } from '../services/browser-agent.service.js';
import type { DataStoreService } from '../services/data-store.service.js';
import {
  SMTP_PRESETS,
  createNodemailerTransport,
  draftOutreachEmail,
  getStartOfUtcDayIso,
  normalizeEmailAddress,
  parseOutreachCsv,
  sendSingleOutreachEmail,
  splitPostsText,
  extractOutreachLeadsFromPosts,
  verifySmtpSettings,
  type ExtractedOutreachLead,
  type MailTransportFactory,
} from '../services/email-outreach.service.js';
import {
  CreateManualOutreachSchema,
  EmailOutreachStatusSchema,
  ImportOutreachCsvSchema,
  ImportOutreachTextSchema,
  ScanOutreachSchema,
  SendOutreachBatchSchema,
  TestEmailOutreachSettingsSchema,
  UpdateEmailOutreachSettingsSchema,
  UpdateOutreachItemSchema,
  type AuthUser,
  type EmailOutreachItem,
} from '../types.js';

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function draftAndStoreLeads(params: {
  store: DataStoreService;
  user: AuthUser;
  leads: ExtractedOutreachLead[];
  useLlm?: boolean;
  approveNow?: boolean;
}): Promise<{ added: EmailOutreachItem[]; skippedDuplicates: string[] }> {
  if (params.leads.length === 0) {
    return { added: [], skippedDuplicates: [] };
  }

  const [settings, agentConfig, profile] = await Promise.all([
    params.store.getEmailOutreachSettingsView(params.user.id, params.user.email),
    params.store.getDecryptedAgentConfig(params.user.id),
    params.store.getProfile(params.user),
  ]);

  const drafted = [];
  for (const lead of params.leads) {
    const result = await draftOutreachEmail({
      settings,
      agentConfig,
      profile,
      role: lead.role,
      company: lead.company,
      recipientName: lead.recipientName,
      sourceSnippet: lead.sourceSnippet,
      forceLlm: params.useLlm,
    });
    drafted.push({
      ...lead,
      subject: result.subject,
      body: result.body,
      usedLlm: result.usedLlm,
      status: params.approveNow ? ('approved' as const) : ('draft' as const),
    });
  }

  return params.store.createEmailOutreachItems(params.user.id, drafted);
}

async function sendOutreachBatch(params: {
  store: DataStoreService;
  user: AuthUser;
  transportFactory: MailTransportFactory;
  itemIds?: string[];
  allowAutoDrafts?: boolean;
  skipDelay?: boolean;
}): Promise<{
  sent: number;
  failed: number;
  skipped: number;
  limitReached: boolean;
  sentToday: number;
  dailyLimit: number;
  items: EmailOutreachItem[];
  error?: string;
}> {
  const settings = await params.store.getDecryptedEmailOutreachSettings(
    params.user.id,
    params.user.email,
  );
  const sinceIso = getStartOfUtcDayIso();
  let sentToday = await params.store.countSentEmailOutreachSince(params.user.id, sinceIso);

  if (!settings.isConfigured) {
    const items = await params.store.listEmailOutreachItems(params.user.id);
    return {
      sent: 0,
      failed: 0,
      skipped: 0,
      limitReached: false,
      sentToday,
      dailyLimit: settings.dailyLimit,
      items,
      error: 'Configure and save your SMTP email account first.',
    };
  }

  const allItems = await params.store.listEmailOutreachItems(params.user.id);
  const idFilter = params.itemIds && params.itemIds.length > 0 ? new Set(params.itemIds) : null;
  const allowDrafts = Boolean(params.allowAutoDrafts && settings.sendMode === 'auto');

  const candidates = allItems.filter((item) => {
    if (item.status === 'sent' || item.status === 'skipped' || item.status === 'sending') {
      return false;
    }
    if (idFilter) {
      if (!idFilter.has(item.id)) return false;
      return item.status === 'approved' || item.status === 'draft' || item.status === 'failed';
    }
    if (item.status === 'approved') return true;
    return allowDrafts && item.status === 'draft';
  });

  if (candidates.length === 0) {
    return {
      sent: 0,
      failed: 0,
      skipped: 0,
      limitReached: sentToday >= settings.dailyLimit,
      sentToday,
      dailyLimit: settings.dailyLimit,
      items: allItems,
    };
  }

  const resume = settings.attachResume ? await params.store.readResumeBuffer(params.user) : null;
  const alreadySentEmails = new Set(
    allItems
      .filter((item) => item.status === 'sent')
      .map((item) => normalizeEmailAddress(item.recipientEmail)),
  );

  const transport = params.transportFactory({
    smtpHost: settings.smtpHost,
    smtpPort: settings.smtpPort,
    smtpSecure: settings.smtpSecure,
    smtpUser: settings.smtpUser,
    smtpPass: settings.smtpPass,
  });

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let limitReached = false;

  try {
    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i]!;
      const normEmail = normalizeEmailAddress(item.recipientEmail);
      if (alreadySentEmails.has(normEmail)) {
        await params.store.updateEmailOutreachItem(params.user.id, item.id, {
          status: 'skipped',
          errorMessage: 'Duplicate guard: an email was already sent to this address.',
        });
        skipped++;
        continue;
      }

      if (sentToday >= settings.dailyLimit) {
        limitReached = true;
        break;
      }

      await params.store.updateEmailOutreachItem(params.user.id, item.id, {
        status: 'sending',
        errorMessage: '',
      });

      try {
        await sendSingleOutreachEmail({
          settings,
          to: item.recipientEmail,
          subject: item.subject,
          body: item.body,
          attachment: resume
            ? {
                filename: resume.filename,
                content: resume.buffer,
                contentType: resume.mimeType,
              }
            : null,
          transport,
        });

        alreadySentEmails.add(normEmail);
        sent++;
        sentToday++;
        await params.store.updateEmailOutreachItem(params.user.id, item.id, {
          status: 'sent',
          sentAt: new Date().toISOString(),
          attachedResumeName: resume?.filename ?? '',
          errorMessage: '',
        });
      } catch (err) {
        failed++;
        await params.store.updateEmailOutreachItem(params.user.id, item.id, {
          status: 'failed',
          errorMessage: err instanceof Error ? err.message.slice(0, 300) : 'SMTP send failed.',
        });
      }

      if (!params.skipDelay && settings.minDelaySeconds > 0 && i < candidates.length - 1 && sentToday < settings.dailyLimit) {
        await delayMs(settings.minDelaySeconds * 1000);
      }
    }
  } finally {
    transport.close?.();
  }

  const updatedItems = await params.store.listEmailOutreachItems(params.user.id);
  return {
    sent,
    failed,
    skipped,
    limitReached,
    sentToday,
    dailyLimit: settings.dailyLimit,
    items: updatedItems,
  };
}

export function registerOutreachRoutes(
  app: FastifyInstance,
  store: DataStoreService,
  agent: BrowserAgentService,
  options: { mailTransportFactory?: MailTransportFactory } = {},
): void {
  const requireAuth = createAuthGuard(store);
  const transportFactory: MailTransportFactory =
    options.mailTransportFactory ?? createNodemailerTransport;

  app.get('/api/outreach/settings', { preHandler: [requireAuth] }, async (req) => {
    const [settings, profile, sentToday] = await Promise.all([
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
      store.getProfile(req.authUser!),
      store.countSentEmailOutreachSince(req.authUser!.id, getStartOfUtcDayIso()),
    ]);
    return {
      settings,
      presets: SMTP_PRESETS,
      sentToday,
      hasResume: Boolean(profile.resumeFilename),
      resumeFilename: profile.resumeFilename,
    };
  });

  app.put('/api/outreach/settings', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = UpdateEmailOutreachSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid email outreach settings.' });
    }
    const settings = await store.saveEmailOutreachSettings(
      req.authUser!.id,
      parsed.data,
      req.authUser!.email,
    );
    return { settings, presets: SMTP_PRESETS };
  });

  app.post('/api/outreach/settings/test', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = TestEmailOutreachSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid SMTP test settings.' });
    }
    const saved = await store.getDecryptedEmailOutreachSettings(
      req.authUser!.id,
      req.authUser!.email,
    );
    const effectivePass = parsed.data.smtpPass?.trim() || (parsed.data.clearPassword ? '' : saved.smtpPass);
    const result = await verifySmtpSettings(
      {
        smtpHost: parsed.data.smtpHost ?? saved.smtpHost,
        smtpPort: parsed.data.smtpPort ?? saved.smtpPort,
        smtpSecure: parsed.data.smtpSecure ?? saved.smtpSecure,
        smtpUser: parsed.data.smtpUser ?? saved.smtpUser,
        smtpPass: effectivePass,
        fromName: parsed.data.fromName ?? saved.fromName,
        fromEmail: parsed.data.fromEmail ?? saved.fromEmail,
      },
      { sendSample: parsed.data.sendSample, transportFactory },
    );
    return result;
  });

  app.get('/api/outreach/items', { preHandler: [requireAuth] }, async (req) => {
    const rawStatus = (req.query as { status?: string }).status;
    const parsedStatus = rawStatus ? EmailOutreachStatusSchema.safeParse(rawStatus) : null;
    const statusFilter = parsedStatus?.success ? parsedStatus.data : undefined;
    const [items, settings, sentToday] = await Promise.all([
      store.listEmailOutreachItems(req.authUser!.id, statusFilter),
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
      store.countSentEmailOutreachSince(req.authUser!.id, getStartOfUtcDayIso()),
    ]);
    return { items, sentToday, dailyLimit: settings.dailyLimit };
  });

  app.post('/api/outreach/items/manual', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CreateManualOutreachSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Enter a valid recipient email address.' });
    }
    const { added, skippedDuplicates } = await draftAndStoreLeads({
      store,
      user: req.authUser!,
      leads: [
        {
          recipientEmail: normalizeEmailAddress(parsed.data.recipientEmail),
          recipientName: parsed.data.recipientName,
          company: parsed.data.company,
          role: parsed.data.role,
          platform: parsed.data.platform,
          sourceType: 'manual',
          sourceUrl: parsed.data.sourceUrl,
          sourceSnippet: parsed.data.sourceSnippet,
        },
      ],
      useLlm: parsed.data.useLlm,
      approveNow: parsed.data.approveNow,
    });
    if (added.length === 0 && skippedDuplicates.length > 0) {
      return reply.code(409).send({
        error: `${skippedDuplicates[0]} is already in your outreach list.`,
        skippedDuplicates,
      });
    }
    return { item: added[0], added, skippedDuplicates };
  });

  app.post('/api/outreach/items/import-text', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = ImportOutreachTextSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Paste at least one hiring post containing an email address.' });
    }
    const [settings, profile] = await Promise.all([
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
      store.getProfile(req.authUser!),
    ]);
    const chunks = splitPostsText(parsed.data.text);
    const leads = extractOutreachLeadsFromPosts({
      posts: chunks.map((chunk) => ({ text: chunk, url: parsed.data.sourceUrl })),
      platform: parsed.data.platform,
      sourceType: 'paste',
      defaultRole: parsed.data.defaultRole,
      defaultCompany: parsed.data.defaultCompany,
      excludeEmails: [req.authUser!.email, profile.email, settings.fromEmail],
    });
    const { added, skippedDuplicates } = await draftAndStoreLeads({
      store,
      user: req.authUser!,
      leads,
      useLlm: parsed.data.useLlm,
    });
    return {
      foundCount: leads.length,
      addedCount: added.length,
      added,
      skippedDuplicates,
    };
  });

  app.post('/api/outreach/items/import-csv', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = ImportOutreachCsvSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Provide CSV content containing recruiter emails.' });
    }
    const [settings, profile] = await Promise.all([
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
      store.getProfile(req.authUser!),
    ]);
    const leads = parseOutreachCsv(parsed.data.csv, parsed.data.platform, [
      req.authUser!.email,
      profile.email,
      settings.fromEmail,
    ]);
    const { added, skippedDuplicates } = await draftAndStoreLeads({
      store,
      user: req.authUser!,
      leads,
      useLlm: parsed.data.useLlm,
    });
    return {
      foundCount: leads.length,
      addedCount: added.length,
      added,
      skippedDuplicates,
    };
  });

  app.post('/api/outreach/scan', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = ScanOutreachSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid outreach scan request.' });
    }
    const [settings, profile] = await Promise.all([
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
      store.getProfile(req.authUser!),
    ]);

    const scanResult = await agent.scanOutreachEmails(req.authUser!, parsed.data.platform, {
      mode: parsed.data.mode,
      query: parsed.data.query,
      maxScrolls: parsed.data.maxScrolls,
      excludeEmails: [req.authUser!.email, profile.email, settings.fromEmail],
    });

    if (scanResult.gate !== 'none') {
      return {
        url: scanResult.url,
        gate: scanResult.gate,
        gateReason: scanResult.gateReason,
        foundCount: 0,
        addedCount: 0,
        added: [],
        skippedDuplicates: [],
      };
    }

    const { added, skippedDuplicates } = await draftAndStoreLeads({
      store,
      user: req.authUser!,
      leads: scanResult.leads,
      useLlm: parsed.data.useLlm,
    });

    let sendSummary = null;
    if (parsed.data.autoSend && settings.sendMode === 'auto' && added.length > 0) {
      sendSummary = await sendOutreachBatch({
        store,
        user: req.authUser!,
        transportFactory,
        itemIds: added.map((a) => a.id),
        allowAutoDrafts: true,
      });
    }

    return {
      url: scanResult.url,
      gate: 'none',
      gateReason: '',
      foundCount: scanResult.leads.length,
      addedCount: added.length,
      added,
      skippedDuplicates,
      sendSummary,
    };
  });

  app.post('/api/outreach/items/:id/draft', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await store.getEmailOutreachItem(req.authUser!.id, id);
    if (!existing) {
      return reply.code(404).send({ error: 'Outreach item not found.' });
    }
    if (existing.status === 'sent') {
      return reply.code(400).send({ error: 'Cannot re-draft an already sent email.' });
    }
    const useLlmRaw = (req.body as { useLlm?: boolean } | undefined)?.useLlm;
    const [settings, agentConfig, profile] = await Promise.all([
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
      store.getDecryptedAgentConfig(req.authUser!.id),
      store.getProfile(req.authUser!),
    ]);
    const drafted = await draftOutreachEmail({
      settings,
      agentConfig,
      profile,
      role: existing.role,
      company: existing.company,
      recipientName: existing.recipientName,
      sourceSnippet: existing.sourceSnippet,
      forceLlm: useLlmRaw,
    });
    const item = await store.updateEmailOutreachItem(req.authUser!.id, id, {
      subject: drafted.subject,
      body: drafted.body,
      usedLlm: drafted.usedLlm,
    });
    return { item };
  });

  app.patch('/api/outreach/items/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = await store.getEmailOutreachItem(req.authUser!.id, id);
    if (!existing) {
      return reply.code(404).send({ error: 'Outreach item not found.' });
    }
    if (existing.status === 'sent') {
      return reply.code(400).send({ error: 'Sent emails cannot be modified.' });
    }
    const parsed = UpdateOutreachItemSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid outreach update payload.' });
    }
    const item = await store.updateEmailOutreachItem(req.authUser!.id, id, {
      ...parsed.data,
      ...(parsed.data.status && parsed.data.status !== existing.status ? { errorMessage: '' } : {}),
    });
    return { item };
  });

  app.delete('/api/outreach/items/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = await store.deleteEmailOutreachItem(req.authUser!.id, id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Outreach item not found.' });
    }
    return { deleted: true };
  });

  app.post('/api/outreach/send', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = SendOutreachBatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid send request.' });
    }
    const summary = await sendOutreachBatch({
      store,
      user: req.authUser!,
      transportFactory,
      itemIds: parsed.data.itemIds,
      allowAutoDrafts: parsed.data.allowAutoDrafts,
      skipDelay: parsed.data.skipDelay,
    });
    if (summary.error) {
      return reply.code(400).send(summary);
    }
    return summary;
  });
}
