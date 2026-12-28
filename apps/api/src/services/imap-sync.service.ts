import { ImapFlow } from 'imapflow';
import type { AuthUser, EmailOutreachItem } from '../types.js';
import type { DataStoreService } from './data-store.service.js';
import { parseJobAlertEmails, type DiscoveredJobItem } from './discovery.service.js';
import {
  normalizeEmailAddress,
  type ExtractedOutreachLead,
} from './email-outreach.service.js';
import { loadExistingApplications } from './found-jobs.js';
import { stripQuotedReply } from './interview-time.js';
import { classifyReplyAndSuggest, nextInterviewTime } from './reply-intelligence.service.js';

export interface ImapConfigDefaults {
  host: string;
  port: number;
  secure: boolean;
}

export function inferImapFromSmtpHost(smtpHost: string): ImapConfigDefaults {
  const host = smtpHost.trim().toLowerCase();
  if (host.includes('gmail')) return { host: 'imap.gmail.com', port: 993, secure: true };
  if (host.includes('office365') || host.includes('outlook') || host.includes('hotmail')) {
    return { host: 'outlook.office365.com', port: 993, secure: true };
  }
  if (host.includes('zoho')) return { host: 'imap.zoho.com', port: 993, secure: true };
  if (host.includes('yahoo')) return { host: 'imap.mail.yahoo.com', port: 993, secure: true };
  if (host.startsWith('smtp.')) {
    return { host: `imap.${host.slice(5)}`, port: 993, secure: true };
  }
  return { host: '', port: 993, secure: true };
}

export interface ImapFetchedMessage {
  uid: number;
  from: string;
  subject: string;
  date: Date;
  inReplyTo: string;
  references: string[];
  textPreview: string;
}

export interface ImapClientLike {
  fetchRecentMessages(options: { since: Date; limit: number }): Promise<ImapFetchedMessage[]>;
  close(): Promise<void>;
}

export type ImapClientFactory = (config: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}) => ImapClientLike;

function cleanMessageId(raw: string): string {
  return raw.trim().replace(/^<|>$/g, '').toLowerCase();
}

const HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', hellip: '…', bull: '•', middot: '·', copy: '©', reg: '®', zwnj: '', zwj: '', shy: '',
};

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>|<\/(?:p|div|tr|li|h[1-6]|table)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
      if (name) return HTML_ENTITIES[String(name).toLowerCase()] ?? all;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

function decodeText(bytes: Buffer, charset: string): string {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return bytes.toString('utf8');
  }
}

/** Reads one part of an email: its own headers, a blank line, then the content. */
function readEmailPart(raw: string, depth: number): { plain: string; html: string } {
  const split = raw.match(/\r?\n\r?\n/);
  const head = split ? raw.slice(0, split.index) : '';
  const content = split ? raw.slice(split.index! + split[0].length) : raw;
  const headers = head.replace(/\r?\n[ \t]+/g, ' ');
  const type = headers.match(/^content-type:\s*([^\r\n]*)/im)?.[1] ?? 'text/plain';

  const boundary = type.match(/boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))/i);
  if (/^multipart\//i.test(type) && boundary && depth < 6) {
    const found = { plain: '', html: '' };
    for (const chunk of `\n${content}`.split(`\n--${boundary[1] ?? boundary[2]}`).slice(1)) {
      if (chunk.startsWith('--')) break;
      const part = readEmailPart(chunk.replace(/^[^\n]*\n/, ''), depth + 1);
      found.plain ||= part.plain;
      found.html ||= part.html;
    }
    return found;
  }
  if (!/^text\//i.test(type) || /^content-disposition:\s*attachment/im.test(headers)) {
    return { plain: '', html: '' };
  }

  const encoding = headers.match(/^content-transfer-encoding:\s*([\w-]+)/im)?.[1]?.toLowerCase() ?? '';
  let bytes = Buffer.from(content, 'latin1');
  if (encoding === 'base64') {
    bytes = Buffer.from(content.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  } else if (encoding === 'quoted-printable') {
    bytes = Buffer.from(
      content
        .replace(/=[ \t]*\r?\n/g, '')
        .replace(/=([\dA-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
      'latin1',
    );
  }
  const text = decodeText(bytes, type.match(/charset\s*=\s*"?([\w.:-]+)/i)?.[1] ?? '');
  return /^text\/html/i.test(type) ? { plain: '', html: htmlToText(text) } : { plain: text, html: '' };
}

/** The readable text of an email as it arrives from the mail server. */
export function parseEmailBody(source: Buffer | string | undefined): string {
  if (!source) return '';
  const raw = typeof source === 'string' ? Buffer.from(source, 'utf8').toString('latin1') : source.toString('latin1');
  const { plain, html } = readEmailPart(raw, 0);
  return (plain.trim() ? plain : html)
    .replace(/[ \t\r\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function createImapflowClientFactory(): ImapClientFactory {
  return (config) => {
    const client = new ImapFlow({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: {
        user: config.user,
        pass: config.pass,
      },
      logger: false,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });

    return {
      async fetchRecentMessages({ since, limit }) {
        await client.connect();
        const lock = await client.getMailboxLock('INBOX', { readOnly: true });
        try {
          const results: ImapFetchedMessage[] = [];
          const uidsRaw = await client.search({ since }, { uid: true });
          const uids = Array.isArray(uidsRaw) ? uidsRaw.slice(-Math.max(1, Math.min(200, limit))) : [];
          if (uids.length === 0) return [];

          for await (const msg of client.fetch(
            uids,
            {
              uid: true,
              envelope: true,
              headers: ['in-reply-to', 'references'],
              source: { maxLength: 60_000 },
            },
            { uid: true },
          )) {
            const fromAddr = msg.envelope?.from?.[0]?.address ?? '';
            const headersStr = msg.headers ? msg.headers.toString('utf8') : '';
            const inReplyMatch = headersStr.match(/^in-reply-to:\s*(.+)$/im);
            const refsMatch = headersStr.match(/^references:\s*(.+)$/im);
            const refIds = refsMatch?.[1]
              ? refsMatch[1].match(/<[^>]+>/g) ?? refsMatch[1].split(/\s+/).filter(Boolean)
              : [];
            results.push({
              uid: msg.uid,
              from: normalizeEmailAddress(fromAddr),
              subject: String(msg.envelope?.subject ?? ''),
              date: msg.envelope?.date ? new Date(msg.envelope.date) : new Date(),
              inReplyTo: msg.envelope?.inReplyTo || inReplyMatch?.[1]?.trim() || '',
              references: refIds,
              textPreview: parseEmailBody(msg.source).slice(0, 12_000),
            });
          }
          return results;
        } finally {
          lock.release();
        }
      },
      async close() {
        await client.logout().catch(() => undefined);
      },
    };
  };
}

const BOUNCE_SENDER_RE = /^(?:mailer-daemon|postmaster|mail-delivery|bounce|noreply-dmarc)@/i;
const BOUNCE_SUBJECT_RE =
  /(?:undeliverable|delivery\s+status\s+notification|mail\s+delivery\s+failed|delivery\s+failure|returned\s+mail|address\s+not\s+found|failure\s+notice|recipient\s+rejected)/i;

export interface ReplyMatchOutcome {
  kind: 'replied' | 'bounced';
  item: EmailOutreachItem;
  snippet: string;
  atIso: string;
}

/** What the sender wrote now, on one line, without the older email quoted below it. */
function replySnippet(message: ImapFetchedMessage): string {
  const text = stripQuotedReply(message.textPreview).replace(/\s+/g, ' ').trim();
  return (text || message.subject || 'Reply received').slice(0, 600);
}

export function classifyIncomingMessage(params: {
  message: ImapFetchedMessage;
  sentItems: EmailOutreachItem[];
  selfEmail?: string;
}): ReplyMatchOutcome | null {
  const { message, sentItems } = params;
  if (sentItems.length === 0) return null;

  const fromNorm = normalizeEmailAddress(message.from);
  const selfNorm = normalizeEmailAddress(params.selfEmail ?? '');
  const isBounce =
    BOUNCE_SENDER_RE.test(fromNorm) || BOUNCE_SUBJECT_RE.test(message.subject);

  const referencedIds = new Set(
    [message.inReplyTo, ...message.references].map(cleanMessageId).filter(Boolean),
  );
  const haystack = `${message.subject}\n${message.textPreview}`.toLowerCase();

  if (isBounce) {
    for (const item of sentItems) {
      const recipNorm = normalizeEmailAddress(item.recipientEmail);
      const itemMsgId = cleanMessageId(item.messageId ?? '');
      const matchedId = Boolean(itemMsgId && referencedIds.has(itemMsgId));
      const matchedEmail = Boolean(recipNorm && haystack.includes(recipNorm));
      if (matchedId || matchedEmail) {
        return {
          kind: 'bounced',
          item,
          snippet: (message.textPreview || message.subject || 'Delivery failed / bounced').slice(0, 280),
          atIso: Number.isNaN(message.date.getTime())
            ? new Date().toISOString()
            : message.date.toISOString(),
        };
      }
    }
    return null;
  }

  // Skip self-sent digests / messages from the candidate's own address
  if (fromNorm && selfNorm && fromNorm === selfNorm) return null;

  // Prefer exact Message-ID thread match
  if (referencedIds.size > 0) {
    for (const item of sentItems) {
      const itemMsgId = cleanMessageId(item.messageId ?? '');
      if (itemMsgId && referencedIds.has(itemMsgId)) {
        return {
          kind: 'replied',
          item,
          snippet: replySnippet(message),
          atIso: Number.isNaN(message.date.getTime())
            ? new Date().toISOString()
            : message.date.toISOString(),
        };
      }
    }
  }

  // Fallback: sender matches a sent recipient address & message arrived after send time
  if (fromNorm) {
    for (const item of sentItems) {
      const recipNorm = normalizeEmailAddress(item.recipientEmail);
      if (recipNorm !== fromNorm) continue;
      const sentMs = item.sentAt ? new Date(item.sentAt).getTime() : 0;
      const msgMs = message.date.getTime();
      if (sentMs > 0 && !Number.isNaN(msgMs) && msgMs < sentMs - 60_000) continue;
      return {
        kind: 'replied',
        item,
        snippet: replySnippet(message),
        atIso: Number.isNaN(msgMs) ? new Date().toISOString() : message.date.toISOString(),
      };
    }
  }

  return null;
}

export async function syncUserImapReplies(params: {
  store: DataStoreService;
  user: AuthUser;
  imapClientFactory?: ImapClientFactory;
  lookbackDays?: number;
  maxMessages?: number;
}): Promise<{
  ok: boolean;
  scanned: number;
  replied: number;
  bounced: number;
  message: string;
}> {
  const settings = await params.store.getDecryptedEmailOutreachSettings(
    params.user.id,
    params.user.email,
  );
  if (!settings.smtpUser || !settings.smtpPass) {
    return {
      ok: false,
      scanned: 0,
      replied: 0,
      bounced: 0,
      message: 'Connect your SMTP email username & App Password first.',
    };
  }

  const inferred = inferImapFromSmtpHost(settings.smtpHost);
  const imapHost = (settings.imapHost || inferred.host).trim();
  const imapPort = settings.imapPort || inferred.port || 993;
  const imapSecure = settings.imapSecure ?? true;

  if (!imapHost) {
    return {
      ok: false,
      scanned: 0,
      replied: 0,
      bounced: 0,
      message: 'Enter your IMAP host (e.g. imap.gmail.com) in automation/outreach settings.',
    };
  }

  const allItems = await params.store.listEmailOutreachItems(params.user.id);
  const sentItems = allItems.filter((item) => item.status === 'sent');
  if (sentItems.length === 0) {
    await params.store.saveEmailOutreachSettings(
      params.user.id,
      { lastImapSyncAt: new Date().toISOString() },
      params.user.email,
    );
    return {
      ok: true,
      scanned: 0,
      replied: 0,
      bounced: 0,
      message: 'No sent outreach emails to check yet.',
    };
  }
  const profile = await params.store.getProfile(params.user);

  const factory = params.imapClientFactory ?? createImapflowClientFactory();
  const client = factory({
    host: imapHost,
    port: imapPort,
    secure: imapSecure,
    user: settings.smtpUser,
    pass: settings.smtpPass,
  });

  const since = new Date(Date.now() - Math.max(1, params.lookbackDays ?? 14) * 86_400_000);
  let scanned = 0;
  let replied = 0;
  let bounced = 0;

  try {
    const messages = await client.fetchRecentMessages({
      since,
      limit: params.maxMessages ?? 100,
    });
    scanned = messages.length;

    // Oldest first, so the newest reply has the last word.
    const ordered = [...messages].sort((a, b) => (a.date.getTime() || 0) - (b.date.getTime() || 0));
    const latest = new Map<string, EmailOutreachItem>();
    for (const msg of ordered) {
      const outcome = classifyIncomingMessage({
        message: msg,
        sentItems,
        selfEmail: settings.fromEmail || settings.smtpUser,
      });
      if (!outcome) continue;

      const item = latest.get(outcome.item.id) ?? outcome.item;
      // Don't downgrade an already-replied email to bounced
      if (outcome.kind === 'bounced' && item.replyStatus !== 'none') continue;
      const readUntil = item.replyStatus === 'replied' && item.repliedAt ? Date.parse(item.repliedAt) : NaN;
      if (item.replyStatus === 'replied' && !(msg.date.getTime() > readUntil)) continue;

      const written = stripQuotedReply(msg.textPreview) || outcome.snippet;
      const classified = classifyReplyAndSuggest({
        subject: msg.subject,
        snippet: written,
        isBounce: outcome.kind === 'bounced',
        item,
        profile,
        referenceDate: msg.date,
        timeZone: settings.automationTimezone,
      });

      // An "I am away" message says nothing new once someone has really answered.
      if (classified.category === 'ooo' && item.replyStatus === 'replied' && item.replyCategory !== 'ooo') continue;

      const interview = outcome.kind === 'replied' ? nextInterviewTime(item, classified, written) : {};
      const nextAt = interview.interviewAt === undefined ? item.interviewAt : interview.interviewAt;
      const stillInvited =
        Boolean(nextAt) && item.replyCategory === 'interview_invite' && classified.category !== 'rejection';

      const saved = await params.store.updateEmailOutreachItem(params.user.id, item.id, {
        replyStatus: outcome.kind,
        replyCategory: stillInvited ? 'interview_invite' : classified.category,
        replySnippet: outcome.snippet,
        suggestedReply: classified.suggestedReply,
        meetingUrl: classified.meetingUrl || (nextAt ? item.meetingUrl ?? '' : ''),
        ...interview,
        repliedAt: outcome.atIso,
      });
      if (saved) latest.set(item.id, saved);
      if (outcome.kind === 'replied') replied++;
      else bounced++;
    }

    await params.store.saveEmailOutreachSettings(
      params.user.id,
      { lastImapSyncAt: new Date().toISOString() },
      params.user.email,
    );

    return {
      ok: true,
      scanned,
      replied,
      bounced,
      message: `Checked ${scanned} inbox message(s): ${replied} new reply(ies), ${bounced} bounce(s).`,
    };
  } catch (err) {
    return {
      ok: false,
      scanned,
      replied,
      bounced,
      message: err instanceof Error ? err.message.slice(0, 220) : 'IMAP sync failed.',
    };
  } finally {
    await client.close().catch(() => undefined);
  }
}

export async function syncJobAlertEmails(params: {
  store: DataStoreService;
  user: AuthUser;
  imapClientFactory?: ImapClientFactory;
  lookbackDays?: number;
  maxMessages?: number;
}): Promise<{
  ok: boolean;
  scanned: number;
  jobs: DiscoveredJobItem[];
  directEmails: ExtractedOutreachLead[];
  message: string;
}> {
  const settings = await params.store.getDecryptedEmailOutreachSettings(
    params.user.id,
    params.user.email,
  );
  if (!settings.smtpUser || !settings.smtpPass) {
    return {
      ok: false,
      scanned: 0,
      jobs: [],
      directEmails: [],
      message: 'Connect your SMTP email username & App Password first.',
    };
  }
  const inferred = inferImapFromSmtpHost(settings.smtpHost);
  const imapHost = (settings.imapHost || inferred.host).trim();
  const imapPort = settings.imapPort || inferred.port || 993;
  const imapSecure = settings.imapSecure ?? true;
  if (!imapHost) {
    return {
      ok: false,
      scanned: 0,
      jobs: [],
      directEmails: [],
      message: 'Enter your IMAP host (e.g. imap.gmail.com) first.',
    };
  }

  const profile = await params.store.getProfile(params.user);
  const factory = params.imapClientFactory ?? createImapflowClientFactory();
  const client = factory({
    host: imapHost,
    port: imapPort,
    secure: imapSecure,
    user: settings.smtpUser,
    pass: settings.smtpPass,
  });

  const since = new Date(Date.now() - Math.max(1, params.lookbackDays ?? 7) * 86_400_000);
  try {
    const messages = await client.fetchRecentMessages({
      since,
      limit: params.maxMessages ?? 100,
    });
    const parsed = parseJobAlertEmails({
      messages,
      profile,
      excludeEmails: [params.user.email, profile.email, settings.fromEmail].filter(Boolean),
      maxJobAgeDays: settings.maxJobAgeDays,
      minExpectedInrLpa: settings.minExpectedInrLpa,
      minExpectedUsdAnnual: settings.minExpectedUsdAnnual,
      minMatchScore: settings.minMatchScore,
      existingApplications: await loadExistingApplications(params.store, params.user),
    });
    return {
      ok: true,
      scanned: messages.length,
      jobs: parsed.jobs,
      directEmails: parsed.directEmails,
      message: `Scanned ${messages.length} inbox email(s): found ${parsed.jobs.length} job link(s) and ${parsed.directEmails.length} direct hiring email(s).`,
    };
  } catch (err) {
    return {
      ok: false,
      scanned: 0,
      jobs: [],
      directEmails: [],
      message: err instanceof Error ? err.message.slice(0, 220) : 'Job-alert IMAP sync failed.',
    };
  } finally {
    await client.close().catch(() => undefined);
  }
}
