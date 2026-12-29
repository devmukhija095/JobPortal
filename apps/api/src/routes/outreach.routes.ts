import type { FastifyInstance } from 'fastify';
import { env } from '../config/env.js';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import type { BrowserAgentService } from '../services/browser-agent.service.js';
import type { DataStoreService } from '../services/data-store.service.js';
import {
  buildGmailAuthUrl,
  exchangeGmailAuthCode,
  resolveGmailRedirectUri,
  signGmailOAuthState,
  verifyGmailOAuthState,
} from '../services/https-mail.service.js';
import {
  SMTP_PRESETS,
  createNodemailerTransport,
  draftOutreachEmail,
  extractLeadsAndPhoneLeadsFromPosts,
  getStartOfUtcDayIso,
  normalizeEmailAddress,
  normalizePhoneNumber,
  parseOutreachCsv,
  splitPostsText,
  verifySmtpSettings,
  type MailTransportFactory,
} from '../services/email-outreach.service.js';
import { isSafePublicHttpUrl } from '../services/discovery.service.js';
import type { MxResolver } from '../services/email-safety.service.js';
import {
  inferImapFromSmtpHost,
  syncUserImapReplies,
  type ImapClientFactory,
} from '../services/imap-sync.service.js';
import { parseLocalDateTime } from '../services/interview-time.js';
import { draftAndStoreLeads, sendOutreachBatch } from '../services/outreach-runner.js';
import {
  buildPrefilledWhatsAppUrl,
  formatProjectsLine,
  pickRelevantProjects,
} from '../services/whatsapp-projects.service.js';
import {
  CreateManualOutreachSchema,
  CreateManualPhoneLeadSchema,
  EmailOutreachStatusSchema,
  ImportOutreachCsvSchema,
  ImportOutreachTextSchema,
  ScanOutreachSchema,
  SendOutreachBatchSchema,
  SetInterviewTimeSchema,
  TestEmailOutreachSettingsSchema,
  UpdateEmailOutreachSettingsSchema,
  UpdateOutreachItemSchema,
  UpdatePhoneLeadSchema,
  type PhoneLeadStatus,
} from '../types.js';

export function registerOutreachRoutes(
  app: FastifyInstance,
  store: DataStoreService,
  agent: BrowserAgentService,
  options: {
    mailTransportFactory?: MailTransportFactory;
    imapClientFactory?: ImapClientFactory;
    mxResolver?: MxResolver;
    fetchFn?: typeof fetch;
  } = {},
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
      imapDefaults: inferImapFromSmtpHost(settings.smtpHost),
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
    if (
      parsed.data.alertWebhookUrl !== undefined &&
      parsed.data.alertWebhookUrl.trim() !== '' &&
      !isSafePublicHttpUrl(parsed.data.alertWebhookUrl.trim())
    ) {
      return reply.code(400).send({ error: 'Alert webhook URL must be a public http/https URL.' });
    }
    const settings = await store.saveEmailOutreachSettings(
      req.authUser!.id,
      parsed.data,
      req.authUser!.email,
    );
    return { settings, presets: SMTP_PRESETS };
  });

  app.get('/api/outreach/gmail/auth-url', { preHandler: [requireAuth] }, async (req, reply) => {
    const saved = await store.getDecryptedEmailOutreachSettings(
      req.authUser!.id,
      req.authUser!.email,
    );
    const clientId = (saved.gmailClientId || env.GMAIL_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = (saved.gmailClientSecret || env.GMAIL_OAUTH_CLIENT_SECRET || '').trim();
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0]!.trim();
    const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0]!.trim();
    const origin = hostHeader ? `${protoHeader}://${hostHeader}` : '';
    const redirectUri = resolveGmailRedirectUri(origin);

    if (!clientId || !clientSecret) {
      return reply.code(400).send({
        error: 'Enter your Google OAuth Client ID and Client Secret first (or set GMAIL_OAUTH_CLIENT_ID / GMAIL_OAUTH_CLIENT_SECRET on Railway).',
        redirectUri,
      });
    }
    const state = signGmailOAuthState(req.authUser!.id);
    const authUrl = buildGmailAuthUrl({ clientId, redirectUri, state });
    return { authUrl, redirectUri };
  });

  app.get('/api/outreach/gmail/callback', async (req, reply) => {
    const webBase = (env.WEB_URL.split(',')[0]?.trim().replace(/\/+$/, '') || 'http://localhost:5173');
    const q = (req.query ?? {}) as { code?: string; state?: string; error?: string };
    const failRedirect = (msg: string) =>
      reply.redirect(`${webBase}/settings?tab=email&gmail_error=${encodeURIComponent(msg.slice(0, 200))}`);

    if (q.error) {
      return failRedirect(`Google authorization cancelled: ${q.error}`);
    }
    const userId = verifyGmailOAuthState(String(q.state ?? ''));
    if (!userId) {
      return failRedirect('Invalid or expired OAuth state. Please click Connect Gmail again.');
    }
    if (!q.code) {
      return failRedirect('Missing authorization code from Google.');
    }

    try {
      const saved = await store.getDecryptedEmailOutreachSettings(userId, '');
      const clientId = (saved.gmailClientId || env.GMAIL_OAUTH_CLIENT_ID || '').trim();
      const clientSecret = (saved.gmailClientSecret || env.GMAIL_OAUTH_CLIENT_SECRET || '').trim();
      const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0]!.trim();
      const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0]!.trim();
      const origin = hostHeader ? `${protoHeader}://${hostHeader}` : '';
      const redirectUri = resolveGmailRedirectUri(origin);

      const exchanged = await exchangeGmailAuthCode({
        code: q.code,
        clientId,
        clientSecret,
        redirectUri,
        fetchFn: options.fetchFn,
      });

      await store.saveEmailOutreachSettings(
        userId,
        {
          emailTransport: 'gmail_api',
          gmailRefreshToken: exchanged.refreshToken,
          ...(exchanged.email ? { fromEmail: exchanged.email, smtpUser: exchanged.email } : {}),
        },
        exchanged.email,
      );
      return reply.redirect(`${webBase}/settings?tab=email&gmail=connected`);
    } catch (err) {
      return failRedirect(err instanceof Error ? err.message : 'Failed to connect Gmail.');
    }
  });

  app.post('/api/outreach/settings/test', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = TestEmailOutreachSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid email test settings.' });
    }
    const saved = await store.getDecryptedEmailOutreachSettings(
      req.authUser!.id,
      req.authUser!.email,
    );
    const effectivePass = parsed.data.smtpPass?.trim() || (parsed.data.clearPassword ? '' : saved.smtpPass);
    const effectiveGmailSecret =
      parsed.data.gmailClientSecret?.trim() ||
      (parsed.data.clearGmailCredentials ? '' : saved.gmailClientSecret);
    const effectiveGmailRefresh =
      parsed.data.gmailRefreshToken?.trim() ||
      (parsed.data.clearGmailCredentials ? '' : saved.gmailRefreshToken);
    const effectiveBrevoKey =
      parsed.data.brevoApiKey?.trim() ||
      (parsed.data.clearBrevoApiKey ? '' : saved.brevoApiKey);

    const result = await verifySmtpSettings(
      {
        emailTransport: parsed.data.emailTransport ?? saved.emailTransport ?? 'smtp',
        gmailClientId: parsed.data.gmailClientId ?? saved.gmailClientId,
        gmailClientSecret: effectiveGmailSecret,
        gmailRefreshToken: effectiveGmailRefresh,
        brevoApiKey: effectiveBrevoKey,
        smtpHost: parsed.data.smtpHost ?? saved.smtpHost,
        smtpPort: parsed.data.smtpPort ?? saved.smtpPort,
        smtpSecure: parsed.data.smtpSecure ?? saved.smtpSecure,
        smtpUser: parsed.data.smtpUser ?? saved.smtpUser,
        smtpPass: effectivePass,
        fromName: parsed.data.fromName ?? saved.fromName,
        fromEmail: parsed.data.fromEmail ?? saved.fromEmail,
      },
      { sendSample: parsed.data.sendSample, transportFactory, fetchFn: options.fetchFn },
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
          location: parsed.data.location,
          contactPhone: parsed.data.contactPhone,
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
    const { emailLeads, phoneLeads } = extractLeadsAndPhoneLeadsFromPosts({
      posts: chunks.map((chunk) => ({ text: chunk, url: parsed.data.sourceUrl })),
      platform: parsed.data.platform,
      sourceType: 'paste',
      defaultRole: parsed.data.defaultRole,
      defaultCompany: parsed.data.defaultCompany,
      excludeEmails: [req.authUser!.email, profile.email, settings.fromEmail],
    });
    const [{ added, skippedDuplicates }, phoneResult] = await Promise.all([
      draftAndStoreLeads({
        store,
        user: req.authUser!,
        leads: emailLeads,
        useLlm: parsed.data.useLlm,
      }),
      phoneLeads.length > 0
        ? store.createPhoneOutreachLeads(req.authUser!.id, phoneLeads)
        : Promise.resolve({ added: [], skippedDuplicates: [] }),
    ]);
    return {
      foundCount: emailLeads.length,
      addedCount: added.length,
      added,
      skippedDuplicates,
      phoneLeadsFoundCount: phoneLeads.length,
      phoneLeadsAddedCount: phoneResult.added.length,
      phoneLeadsAdded: phoneResult.added,
      phoneSkippedDuplicates: phoneResult.skippedDuplicates,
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
      query:
        parsed.data.query?.trim() ||
        `hiring ${profile.preferredRoles[0] || profile.headline || 'software engineer'} email`,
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
        skippedNotFit: [],
        phoneLeadsFoundCount: 0,
        phoneLeadsAddedCount: 0,
        phoneLeadsAdded: [],
        phoneSkippedDuplicates: [],
      };
    }

    const [{ added, skippedDuplicates, skippedNotFit }, phoneResult] = await Promise.all([
      draftAndStoreLeads({
        store,
        user: req.authUser!,
        leads: scanResult.leads,
        useLlm: parsed.data.useLlm,
        checkFit: true,
      }),
      scanResult.phoneLeads.length > 0
        ? store.createPhoneOutreachLeads(req.authUser!.id, scanResult.phoneLeads)
        : Promise.resolve({ added: [], skippedDuplicates: [] }),
    ]);

    let sendSummary = null;
    if (parsed.data.autoSend && settings.sendMode === 'auto' && added.length > 0) {
      sendSummary = await sendOutreachBatch({
        store,
        user: req.authUser!,
        transportFactory,
        itemIds: added.map((a) => a.id),
        pickedByApp: true,
        allowAutoDrafts: true,
        mxResolver: options.mxResolver,
        fetchFn: options.fetchFn,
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
      skippedNotFit,
      jobSeekersSkipped: scanResult.jobSeekerEmails?.length ?? 0,
      phoneLeadsFoundCount: scanResult.phoneLeads.length,
      phoneLeadsAddedCount: phoneResult.added.length,
      phoneLeadsAdded: phoneResult.added,
      phoneSkippedDuplicates: phoneResult.skippedDuplicates,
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
    const [settings, agentConfig, profile, projects] = await Promise.all([
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
      store.getDecryptedAgentConfig(req.authUser!.id),
      store.getProfile(req.authUser!),
      store.listCandidateProjects(req.authUser!.id),
    ]);
    const projectsLine = formatProjectsLine(
      pickRelevantProjects({
        projects,
        jobText: `${existing.role} ${existing.company} ${existing.sourceSnippet}`,
        limit: 2,
      }),
    );
    const drafted = await draftOutreachEmail({
      settings,
      agentConfig,
      profile,
      role: existing.role,
      company: existing.company,
      location: existing.location,
      recipientName: existing.recipientName,
      sourceSnippet: existing.sourceSnippet,
      projectsLine,
      forceLlm: useLlmRaw,
    });
    const item = await store.updateEmailOutreachItem(req.authUser!.id, id, {
      subject: drafted.subject,
      body: drafted.body,
      usedLlm: drafted.usedLlm,
      matchScore: drafted.matchScore,
      matchReasons: drafted.matchReasons,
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

  // The interview time the person typed. The app never changes it afterwards.
  app.put('/api/outreach/items/:id/interview', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SetInterviewTimeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Choose a date and a time.' });
    }
    const user = req.authUser!;
    if (!(await store.getEmailOutreachItem(user.id, id))) {
      return reply.code(404).send({ error: 'Outreach item not found.' });
    }
    const settings = await store.getEmailOutreachSettingsView(user.id, user.email);
    const at = parsed.data.localTime
      ? parseLocalDateTime(parsed.data.localTime, settings.automationTimezone)
      : null;
    if (parsed.data.localTime && !at) {
      return reply.code(400).send({ error: 'That date does not exist. Choose another date and time.' });
    }
    const item = await store.updateEmailOutreachItem(user.id, id, {
      interviewAt: at ? at.toISOString() : null,
      interviewSource: 'user',
    });
    if (item?.interviewSource !== 'user') {
      return reply.code(500).send({
        error: 'Your interview time could not be saved. If you use Supabase, run migration 0012 first.',
      });
    }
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
      mxResolver: options.mxResolver,
      fetchFn: options.fetchFn,
    });
    if (summary.error) {
      return reply.code(400).send(summary);
    }
    return summary;
  });

  app.post('/api/outreach/sync-replies', { preHandler: [requireAuth] }, async (req) => {
    const result = await syncUserImapReplies({
      store,
      user: req.authUser!,
      imapClientFactory: options.imapClientFactory,
    });
    const items = await store.listEmailOutreachItems(req.authUser!.id);
    return { ...result, items };
  });

  // ---- Phone-only Hiring Leads ----

  app.get('/api/outreach/phone-leads', { preHandler: [requireAuth] }, async (req) => {
    const rawStatus = (req.query as { status?: string }).status;
    const statusFilter: PhoneLeadStatus | undefined =
      rawStatus === 'new' || rawStatus === 'contacted' || rawStatus === 'skipped'
        ? rawStatus
        : undefined;
    const [leads, profile] = await Promise.all([
      store.listPhoneOutreachLeads(req.authUser!.id, statusFilter),
      store.getProfile(req.authUser!),
    ]);
    return {
      leads: leads.map((lead) => ({
        ...lead,
        whatsappUrl: buildPrefilledWhatsAppUrl({
          phone: lead.phoneNumber,
          lead,
          profile,
        }),
      })),
    };
  });

  app.post('/api/outreach/phone-leads/manual', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CreateManualPhoneLeadSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Enter a valid contact phone number.' });
    }
    const normalizedPhone = normalizePhoneNumber(parsed.data.phoneNumber);
    if (!normalizedPhone) {
      return reply.code(400).send({ error: 'Enter a valid phone number (7–15 digits).' });
    }
    const { added, skippedDuplicates } = await store.createPhoneOutreachLeads(req.authUser!.id, [
      {
        platform: parsed.data.platform,
        sourceType: 'manual',
        sourceUrl: parsed.data.sourceUrl,
        sourceSnippet: parsed.data.sourceSnippet,
        phoneNumber: parsed.data.phoneNumber.trim(),
        normalizedPhone,
        contactName: parsed.data.contactName,
        company: parsed.data.company,
        role: parsed.data.role,
        location: parsed.data.location,
        notes: parsed.data.notes,
      },
    ]);
    if (added.length === 0 && skippedDuplicates.length > 0) {
      return reply.code(409).send({
        error: `${parsed.data.phoneNumber} is already saved in phone leads.`,
        skippedDuplicates,
      });
    }
    return { lead: added[0], added, skippedDuplicates };
  });

  app.patch('/api/outreach/phone-leads/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdatePhoneLeadSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid phone lead update payload.' });
    }
    const lead = await store.updatePhoneOutreachLead(req.authUser!.id, id, parsed.data);
    if (!lead) {
      return reply.code(404).send({ error: 'Phone lead not found.' });
    }
    return { lead };
  });

  app.delete('/api/outreach/phone-leads/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = await store.deletePhoneOutreachLead(req.authUser!.id, id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Phone lead not found.' });
    }
    return { deleted: true };
  });
}
