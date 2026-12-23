import type { FastifyInstance } from 'fastify';
import path from 'node:path';
import { z } from 'zod';
import { createAuthGuard } from '../middleware/auth.middleware.js';
import { dispatchAllPushAlerts } from '../services/alert-notifier.service.js';
import { buildDailyActionSheet, buildWeeklyAnalytics } from '../services/analytics.service.js';
import type { AutomationSchedulerService } from '../services/automation-scheduler.service.js';
import { buildCoverLetterText, generateSimplePdfBuffer } from '../services/cover-letter-pdf.service.js';
import type { DataStoreService } from '../services/data-store.service.js';
import {
  checkJobLinkHealth,
  crawlPublicAtsBoards,
  fetchPublicJobFeeds,
  findCompanyPublicHiringEmails,
} from '../services/discovery.service.js';
import { createNodemailerTransport, type MailTransportFactory } from '../services/email-outreach.service.js';
import { verifyEmailPreflight, type MxResolver } from '../services/email-safety.service.js';
import { syncJobAlertEmails, type ImapClientFactory } from '../services/imap-sync.service.js';
import { draftAndStoreLeads, runFollowUpBatch } from '../services/outreach-runner.js';
import { generateUniversalQaAndPitches } from '../services/qa-pitch.service.js';
import {
  buildReferralDmDraft,
  findReferralMatches,
  parseLinkedInConnectionsCsv,
} from '../services/referral.service.js';
import {
  buildInterviewCalendarIcs,
  buildInterviewPrepSheet,
} from '../services/reply-intelligence.service.js';
import { pickRelevantProjects } from '../services/whatsapp-projects.service.js';

const ALLOWED_RESUME_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.txt']);

const ProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  url: z.string().trim().url().max(500),
  description: z.string().trim().max(400).optional().default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
});

const AtsDiscoverSchema = z.object({
  targets: z.array(z.string().trim().min(2).max(200)).min(1).max(20),
  saveJobs: z.boolean().optional().default(true),
  draftEmails: z.boolean().optional().default(true),
});

const FeedDiscoverSchema = z.object({
  feeds: z
    .array(z.enum(['hn_hiring', 'arbeitnow', 'remotive', 'remoteok']))
    .min(1)
    .max(4)
    .optional(),
  maxPerFeed: z.coerce.number().int().min(1).max(40).optional().default(20),
  saveJobs: z.boolean().optional().default(true),
  draftEmails: z.boolean().optional().default(true),
});

const CompanyEmailSchema = z.object({
  domainOrUrl: z.string().trim().min(3).max(300),
  draftLeads: z.boolean().optional().default(false),
  role: z.string().trim().max(120).optional().default(''),
  company: z.string().trim().max(120).optional().default(''),
});

const LinkCheckSchema = z.object({
  url: z.string().trim().url().max(1000),
});

const VerifyEmailSchema = z.object({
  email: z.string().trim().min(3).max(200),
});

const QaGenerateSchema = z.object({
  company: z.string().trim().max(120).optional().default(''),
  role: z.string().trim().max(120).optional().default(''),
  jobDescription: z.string().trim().max(4000).optional().default(''),
  saveToMemory: z.boolean().optional().default(false),
});

const ReferralsImportSchema = z.object({
  csv: z.string().min(10).max(1_000_000),
});

const FollowUpsRunSchema = z.object({
  force: z.boolean().optional().default(false),
  skipDelay: z.boolean().optional().default(false),
});

function sanitizeDownloadFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120) || 'document.pdf';
}

export function registerPowerRoutes(
  app: FastifyInstance,
  store: DataStoreService,
  _scheduler: AutomationSchedulerService,
  options: {
    mailTransportFactory?: MailTransportFactory;
    imapClientFactory?: ImapClientFactory;
    fetchFn?: typeof fetch;
    mxResolver?: MxResolver;
  } = {},
): void {
  const requireAuth = createAuthGuard(store);
  const transportFactory = options.mailTransportFactory ?? createNodemailerTransport;

  // ---- Auto-Follow-Up Sequences ----

  app.post('/api/outreach/follow-ups/run', { preHandler: [requireAuth] }, async (req) => {
    const parsed = FollowUpsRunSchema.safeParse(req.body ?? {});
    const opts = parsed.success ? parsed.data : { force: false, skipDelay: false };
    return runFollowUpBatch({
      store,
      user: req.authUser!,
      transportFactory,
      force: opts.force,
      skipDelay: opts.skipDelay,
    });
  });

  // ---- Email Pre-Flight Typo + MX Verifier ----

  app.post('/api/outreach/verify-email', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = VerifyEmailSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Provide an email address to verify.' });
    }
    return verifyEmailPreflight(parsed.data.email, {
      checkMx: true,
      mxResolver: options.mxResolver,
    });
  });

  // ---- Multi-Resume Variants ----

  app.get('/api/resumes', { preHandler: [requireAuth] }, async (req) => {
    const resumes = await store.listResumeVariants(req.authUser!.id);
    return { resumes };
  });

  app.post('/api/resumes', { preHandler: [requireAuth] }, async (req, reply) => {
    let filename = '';
    let mimeType = 'application/octet-stream';
    let fileBuffer: Buffer | null = null;
    let label = '';
    let targetRole = '';
    let skillsRaw = '';
    let isDefault = false;

    for await (const part of req.parts()) {
      if (part.type === 'file') {
        filename = part.filename || 'resume.pdf';
        mimeType = part.mimetype || 'application/octet-stream';
        fileBuffer = await part.toBuffer();
        if (part.file.truncated) {
          return reply.code(413).send({ error: 'Resume file exceeds the 5 MB limit.' });
        }
      } else {
        const val = String(part.value ?? '').trim();
        if (part.fieldname === 'label') label = val.slice(0, 120);
        else if (part.fieldname === 'targetRole') targetRole = val.slice(0, 120);
        else if (part.fieldname === 'skills') skillsRaw = val.slice(0, 600);
        else if (part.fieldname === 'isDefault') isDefault = val === 'true' || val === '1';
      }
    }

    if (!fileBuffer || fileBuffer.length === 0 || !filename) {
      return reply.code(400).send({ error: 'Attach a resume file (.pdf, .doc, .docx, or .txt).' });
    }
    const ext = path.extname(filename).toLowerCase();
    if (!ALLOWED_RESUME_EXTENSIONS.has(ext)) {
      return reply.code(400).send({ error: 'Unsupported file type. Use PDF, DOC, DOCX, or TXT.' });
    }

    const skills = skillsRaw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30);

    const resume = await store.createResumeVariant(req.authUser!.id, {
      label: label || path.basename(filename, ext),
      targetRole,
      skills,
      filename,
      mimeType,
      buffer: fileBuffer,
      isDefault,
    });
    return reply.code(201).send({ resume });
  });

  app.get('/api/resumes/:id/download', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = await store.readResumeVariantBuffer(req.authUser!.id, id);
    if (!result) {
      return reply.code(404).send({ error: 'Resume variant not found.' });
    }
    reply.header('Content-Type', result.mimeType);
    reply.header(
      'Content-Disposition',
      `attachment; filename="${sanitizeDownloadFilename(result.filename)}"`,
    );
    return reply.send(result.buffer);
  });

  app.delete('/api/resumes/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = await store.deleteResumeVariant(req.authUser!.id, id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Resume variant not found.' });
    }
    return { deleted: true };
  });

  // ---- Candidate Projects (Dynamic Proof Picker) ----

  app.get('/api/projects', { preHandler: [requireAuth] }, async (req) => {
    const projects = await store.listCandidateProjects(req.authUser!.id);
    return { projects };
  });

  app.post('/api/projects', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = ProjectSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Enter a project name and valid URL.' });
    }
    const project = await store.createCandidateProject(req.authUser!.id, parsed.data);
    return reply.code(201).send({ project });
  });

  app.delete('/api/projects/:id', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const deleted = await store.deleteCandidateProject(req.authUser!.id, id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Project not found.' });
    }
    return { deleted: true };
  });

  // ---- Auto Cover Letter PDF Download ----

  app.post('/api/outreach/items/:id/cover-letter', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = await store.getEmailOutreachItem(req.authUser!.id, id);
    if (!item) {
      return reply.code(404).send({ error: 'Outreach item not found.' });
    }
    const [profile, projects] = await Promise.all([
      store.getProfile(req.authUser!),
      store.listCandidateProjects(req.authUser!.id),
    ]);
    const matchedSkills = item.matchReasons
      .find((r) => r.startsWith('Skills matched:'))
      ?.replace('Skills matched:', '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const relevantProjects = pickRelevantProjects({
      projects,
      jobText: `${item.role} ${item.company} ${item.sourceSnippet}`,
      limit: 2,
    });
    const cl = buildCoverLetterText({
      profile,
      company: item.company,
      role: item.role,
      location: item.location,
      recipientName: item.recipientName,
      matchedSkills,
      projects: relevantProjects,
    });
    const pdfBuf = generateSimplePdfBuffer({ title: cl.title, body: cl.body });
    reply.header('Content-Type', 'application/pdf');
    reply.header(
      'Content-Disposition',
      `attachment; filename="${sanitizeDownloadFilename(cl.filename)}"`,
    );
    return reply.send(pdfBuf);
  });

  // ---- CAPTCHA-Free Discovery Suite ----

  app.post('/api/discovery/ats', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = AtsDiscoverSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Provide ATS board targets (e.g. greenhouse:stripe, lever:linear, ashby:ramp).' });
    }
    const [profile, settings] = await Promise.all([
      store.getProfile(req.authUser!),
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
    ]);
    const excludeEmails = [req.authUser!.email, profile.email, settings.fromEmail].filter(Boolean);
    const result = await crawlPublicAtsBoards({
      targets: parsed.data.targets,
      profile,
      excludeEmails,
      maxJobAgeDays: settings.maxJobAgeDays,
      minExpectedInrLpa: settings.minExpectedInrLpa,
      minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
      fetchFn: options.fetchFn,
    });

    let savedJobsCount = 0;
    if (parsed.data.saveJobs && result.jobs.length > 0) {
      const saved = await store.createJobs(
        req.authUser!,
        result.jobs.map((j) => ({
          platform: j.platform,
          title: j.title,
          company: j.company,
          location: j.location,
          salary: j.salary,
          jobUrl: j.jobUrl,
          description: j.description,
          status: 'queued' as const,
        })),
      );
      savedJobsCount = saved.length;
    }

    let draftedCount = 0;
    if (parsed.data.draftEmails) {
      const leads = result.jobs.flatMap((j) =>
        j.emails.map((email) => ({
          recipientEmail: email,
          recipientName: '',
          company: j.company,
          role: j.title,
          location: j.location,
          contactPhone: '',
          sourceUrl: j.jobUrl,
          sourceSnippet: j.description.slice(0, 900),
          sourceType: 'page_scan' as const,
          platform: 'company_ats' as const,
        })),
      );
      if (leads.length > 0) {
        const drafted = await draftAndStoreLeads({ store, user: req.authUser!, leads });
        draftedCount = drafted.added.length;
      }
    }

    return {
      foundCount: result.jobs.length,
      savedJobsCount,
      draftedCount,
      jobs: result.jobs,
      errors: result.errors,
    };
  });

  app.post('/api/discovery/feeds', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = FeedDiscoverSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid job feeds request.' });
    }
    const [profile, settings] = await Promise.all([
      store.getProfile(req.authUser!),
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
    ]);
    const excludeEmails = [req.authUser!.email, profile.email, settings.fromEmail].filter(Boolean);
    const result = await fetchPublicJobFeeds({
      feeds: parsed.data.feeds,
      profile,
      excludeEmails,
      maxPerFeed: parsed.data.maxPerFeed,
      maxJobAgeDays: settings.maxJobAgeDays,
      minExpectedInrLpa: settings.minExpectedInrLpa,
      minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
      fetchFn: options.fetchFn,
    });

    let savedJobsCount = 0;
    if (parsed.data.saveJobs && result.jobs.length > 0) {
      const saved = await store.createJobs(
        req.authUser!,
        result.jobs.map((j) => ({
          platform: j.platform,
          title: j.title,
          company: j.company,
          location: j.location,
          salary: j.salary,
          jobUrl: j.jobUrl,
          description: j.description,
          status: 'queued' as const,
        })),
      );
      savedJobsCount = saved.length;
    }

    let draftedCount = 0;
    if (parsed.data.draftEmails && result.emailLeads.length > 0) {
      const drafted = await draftAndStoreLeads({
        store,
        user: req.authUser!,
        leads: result.emailLeads,
      });
      draftedCount = drafted.added.length;
    }

    return {
      foundCount: result.jobs.length,
      emailsFound: result.emailLeads.length,
      savedJobsCount,
      draftedCount,
      jobs: result.jobs,
      errors: result.errors,
    };
  });

  app.post('/api/discovery/company-emails', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = CompanyEmailSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Enter a company domain or career page URL.' });
    }
    const [profile, settings] = await Promise.all([
      store.getProfile(req.authUser!),
      store.getEmailOutreachSettingsView(req.authUser!.id, req.authUser!.email),
    ]);
    const result = await findCompanyPublicHiringEmails({
      domainOrUrl: parsed.data.domainOrUrl,
      excludeEmails: [req.authUser!.email, profile.email, settings.fromEmail].filter(Boolean),
      fetchFn: options.fetchFn,
    });

    let draftedCount = 0;
    if (parsed.data.draftLeads && result.emails.length > 0) {
      const drafted = await draftAndStoreLeads({
        store,
        user: req.authUser!,
        leads: result.emails.slice(0, 3).map((email) => ({
          recipientEmail: email,
          recipientName: '',
          company: parsed.data.company || result.domain,
          role: parsed.data.role,
          location: '',
          contactPhone: '',
          sourceUrl: `https://${result.domain}/careers`,
          sourceSnippet: `Public hiring email found on ${result.domain}.`,
          sourceType: 'page_scan' as const,
          platform: 'company_ats' as const,
        })),
      });
      draftedCount = drafted.added.length;
    }

    return { ...result, draftedCount };
  });

  app.post('/api/discovery/check-link', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = LinkCheckSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Provide a valid job URL.' });
    }
    return checkJobLinkHealth({ url: parsed.data.url, fetchFn: options.fetchFn });
  });

  app.post('/api/discovery/job-alerts', { preHandler: [requireAuth] }, async (req) => {
    const result = await syncJobAlertEmails({
      store,
      user: req.authUser!,
      imapClientFactory: options.imapClientFactory,
    });
    let savedJobsCount = 0;
    let draftedCount = 0;
    if (result.jobs.length > 0) {
      const saved = await store.createJobs(
        req.authUser!,
        result.jobs.map((j) => ({
          platform: j.platform,
          title: j.title,
          company: j.company,
          location: j.location,
          salary: j.salary,
          jobUrl: j.jobUrl,
          description: j.description,
          status: 'queued' as const,
        })),
      );
      savedJobsCount = saved.length;
    }
    if (result.directEmails.length > 0) {
      const drafted = await draftAndStoreLeads({
        store,
        user: req.authUser!,
        leads: result.directEmails,
      });
      draftedCount = drafted.added.length;
    }
    return {
      ok: result.ok,
      scanned: result.scanned,
      jobsFound: result.jobs.length,
      emailsFound: result.directEmails.length,
      savedJobsCount,
      draftedCount,
      message: result.message,
    };
  });

  // ---- Tier 3 #9: Universal Q&A Memory + Project Pitch ----

  app.post('/api/qa/generate', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = QaGenerateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid Q&A generation payload.' });
    }
    const [profile, projects] = await Promise.all([
      store.getProfile(req.authUser!),
      store.listCandidateProjects(req.authUser!.id),
    ]);
    const items = generateUniversalQaAndPitches({
      profile,
      projects,
      company: parsed.data.company,
      role: parsed.data.role,
      jobDescription: parsed.data.jobDescription,
    });
    let savedCount = 0;
    if (parsed.data.saveToMemory) {
      for (const qa of items) {
        await store.upsertTrainedAnswer(req.authUser!.id, {
          questionPattern: qa.questionPattern,
          answer: qa.answer,
          category: qa.category,
          matchMode: 'contains',
          platformScope: 'global',
        });
        savedCount++;
      }
    }
    return { items, savedCount };
  });

  // ---- Tier 3 #10: Weekly Analytics & Response-Rate Optimization ----

  app.get('/api/analytics/weekly', { preHandler: [requireAuth] }, async (req) => {
    const rawDays = Number((req.query as { days?: string }).days ?? 7);
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(90, Math.round(rawDays))) : 7;
    const items = await store.listEmailOutreachItems(req.authUser!.id);
    return buildWeeklyAnalytics({ items, days });
  });

  // ---- Post-Apply: Auto-Saved "Call Recall" Snapshot Search ----

  app.get('/api/recall', { preHandler: [requireAuth] }, async (req) => {
    const q = String((req.query as { q?: string }).q ?? '');
    const snapshots = await store.listCallRecallSnapshots(req.authUser!.id, q);
    return { snapshots };
  });

  // ---- Post-Apply: Interview Invite -> .ics & 1-Page Prep Sheet ----

  app.get('/api/interviews/:id/calendar.ics', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = await store.getEmailOutreachItem(req.authUser!.id, id);
    if (!item) {
      return reply.code(404).send({ error: 'Application not found.' });
    }
    const ics = buildInterviewCalendarIcs({
      id: item.id,
      company: item.company,
      role: item.role,
      recruiterEmail: item.recipientEmail,
      startIso: item.interviewAt,
      meetingUrl: item.meetingUrl,
      notes: item.replySnippet,
    });
    const safeName = sanitizeDownloadFilename(`interview_${item.company || 'call'}.ics`);
    reply.header('Content-Type', 'text/calendar; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${safeName}"`);
    return reply.send(ics);
  });

  app.get('/api/interviews/:id/prep', { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = await store.getEmailOutreachItem(req.authUser!.id, id);
    if (!item) {
      return reply.code(404).send({ error: 'Application not found.' });
    }
    const profile = await store.getProfile(req.authUser!);
    return { prep: buildInterviewPrepSheet({ item, profile }) };
  });

  // ---- Post-Apply: Referral-First Checker (LinkedIn Connections.csv) ----

  app.get('/api/referrals', { preHandler: [requireAuth] }, async (req) => {
    const connections = await store.listLinkedInConnections(req.authUser!.id);
    return { count: connections.length, connections: connections.slice(0, 200) };
  });

  app.post('/api/referrals/import', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = ReferralsImportSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Paste your LinkedIn Connections.csv content.' });
    }
    const parsedRows = parseLinkedInConnectionsCsv(parsed.data.csv);
    if (parsedRows.length === 0) {
      return reply
        .code(400)
        .send({ error: 'No valid LinkedIn connection rows found (expected First Name, Company headers).' });
    }
    const importedCount = await store.replaceLinkedInConnections(req.authUser!.id, parsedRows);
    return { importedCount };
  });

  app.get('/api/referrals/match', { preHandler: [requireAuth] }, async (req, reply) => {
    const query = req.query as { company?: string; role?: string; jobUrl?: string };
    const company = String(query.company ?? '').trim();
    if (!company) {
      return reply.code(400).send({ error: 'Provide a company query parameter.' });
    }
    const [connections, profile] = await Promise.all([
      store.listLinkedInConnections(req.authUser!.id),
      store.getProfile(req.authUser!),
    ]);
    const matches = findReferralMatches({ connections, company }).slice(0, 10);
    return {
      company,
      matches: matches.map((connection) => ({
        connection,
        dmDraft: buildReferralDmDraft({
          connection,
          company,
          role: query.role,
          jobUrl: query.jobUrl,
          profile,
        }),
      })),
    };
  });

  // ---- Post-Apply: 5-Minute "Only Human Needed" Daily Action Sheet ----

  app.get('/api/action-sheet', { preHandler: [requireAuth] }, async (req) => {
    const [profile, outreachItems, phoneLeads, latestReports, connections] = await Promise.all([
      store.getProfile(req.authUser!),
      store.listEmailOutreachItems(req.authUser!.id),
      store.listPhoneOutreachLeads(req.authUser!.id),
      store.listAutomationRunReports(req.authUser!.id, 5),
      store.listLinkedInConnections(req.authUser!.id),
    ]);
    return buildDailyActionSheet({
      profile,
      outreachItems,
      phoneLeads,
      latestReports,
      connections,
    });
  });

  // ---- Instant Push Alert Test (Telegram / Webhook / Email) ----

  app.post('/api/alerts/test', { preHandler: [requireAuth] }, async (req) => {
    const [settings, reports] = await Promise.all([
      store.getDecryptedEmailOutreachSettings(req.authUser!.id, req.authUser!.email),
      store.listAutomationRunReports(req.authUser!.id, 1),
    ]);
    const report = reports[0] ?? {
      id: 'alert-test',
      userId: req.authUser!.id,
      runDate: new Date().toISOString().slice(0, 10),
      triggerType: 'manual_full' as const,
      phase: 'completed' as const,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      scanKeywords: [],
      platformsScanned: [],
      emailsFound: 0,
      draftsAdded: 0,
      phoneLeadsSaved: 0,
      duplicatesSkipped: 0,
      appliedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      dailyCapHit: false,
      appliedCompanies: [],
      notAppliedItems: [],
      gateNotes: [],
      summary: 'Test alert from ApplyPilot confirming your push notification channels.',
    };
    const results = await dispatchAllPushAlerts({
      settings,
      report,
      transportFactory,
      fetchFn: options.fetchFn,
      customTitle: 'ApplyPilot Test Alert',
      customText: 'ApplyPilot push alerts are connected and working properly.',
    });
    return { ok: results.email || results.telegram || results.webhook, results };
  });
}
