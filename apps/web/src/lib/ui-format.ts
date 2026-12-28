/**
 * Pure UI formatting and data-cleanup helpers shared across ApplyPilot screens.
 */

import type { EmailOutreachSendSummary } from '../types';

/** Why a job waits for a check: the first line the app wrote when it saved the job. */
export function jobCheckReason(description: string | undefined): string {
  return (description ?? '').match(/^Please check: ([^\n]+)/)?.[1]?.trim() ?? '';
}

/** What a finished search says on the queue page. */
export function describeSearchResult(res: { message: string; importedCount: number; toCheckCount?: number }): string {
  const toCheck = res.toCheckCount ?? 0;
  const ready = res.importedCount - toCheck;
  if (res.importedCount === 0) return `${res.message} They are all in your list already.`;
  return [
    res.message,
    ready > 0 ? `${ready} added to your queue.` : '',
    toCheck > 0 ? `${toCheck} marked "Check first", because the app is not sure ${toCheck === 1 ? 'it fits' : 'they fit'} you.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** A saved moment as the value of a date-and-time box, at the person's own time zone. */
export function toLocalDateTimeValue(iso: string | null | undefined, timeZone: string): string {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}T${pick('hour')}:${pick('minute')}`;
}

export function splitDelimitedOutsideParens(raw: string): string[] {
  const out: string[] = [];
  let buf = '';
  let depth = 0;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === '(' || ch === '[') {
      depth++;
      buf += ch;
    } else if ((ch === ')' || ch === ']') && depth > 0) {
      depth--;
      buf += ch;
    } else if ((ch === ',' || ch === ';' || ch === '\n') && depth === 0) {
      const clean = buf.trim();
      if (clean) out.push(clean);
      buf = '';
    } else {
      buf += ch;
    }
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * Repairs skill arrays previously split naively on commas inside parentheses
 * (e.g. ["Angular 17 (Signals", "Standalone Components)"] -> ["Angular 17 (Signals, Standalone Components)"]).
 */
export function normalizeSkillList(skills: string[]): string[] {
  const merged: string[] = [];
  let pending = '';
  let openParens = 0;

  for (const raw of skills) {
    const part = raw.trim();
    if (!part) continue;
    const opens = (part.match(/\(/g) ?? []).length;
    const closes = (part.match(/\)/g) ?? []).length;

    if (openParens > 0) {
      pending = `${pending}, ${part}`;
      openParens = Math.max(0, openParens + opens - closes);
      if (openParens === 0) {
        merged.push(fixSkillSpelling(pending));
        pending = '';
      }
    } else if (opens > closes) {
      pending = part;
      openParens = opens - closes;
    } else {
      merged.push(fixSkillSpelling(part));
    }
  }
  if (pending.trim()) {
    merged.push(fixSkillSpelling(pending.trim()));
  }

  const seen = new Set<string>();
  return merged.filter((s) => {
    const key = s.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function fixSkillSpelling(skill: string): string {
  return skill.replace(/\bNodejs\b/gi, 'Node.js').trim();
}

export function cleanCompanyDisplay(raw: string): string {
  const text = (raw || '').trim();
  if (!text) return 'Unknown Company';
  // Strip concatenated LinkedIn feed badge suffixes like "Actively HiringPromoted..."
  const cleaned = text
    .split(/Actively Hiring|Be an early applicant|Promoted|Easy Apply|•|\|/i)[0]
    ?.replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return text.slice(0, 40);
  return cleaned.length > 48 ? `${cleaned.slice(0, 45).trim()}…` : cleaned;
}

export function cleanRoleDisplay(raw: string): string {
  const text = (raw || '').trim();
  if (!text) return 'Open Role';
  // Avoid dumping raw "Role Summary: Responsible for..." paragraphs as headline titles
  const withoutPrefix = text
    .replace(/^(Role Summary|Job Summary|Description|About the Role|Responsibilities)\s*[:\-–]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const firstClause = withoutPrefix.split(/[.\n]/)[0]?.trim() || withoutPrefix;
  if (firstClause.length > 64) {
    return `${firstClause.slice(0, 61).trim()}…`;
  }
  return firstClause;
}

const MONOGRAM_PALETTE = [
  'bg-peach text-link',
  'bg-ok text-ok-ink',
  'bg-sky-soft text-sky-ink',
  'bg-need text-need-ink',
];

export function getCompanyMonogram(company: string): { text: string; className: string } {
  const cleaned = cleanCompanyDisplay(company);
  const words = cleaned.replace(/[^a-zA-Z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  const text =
    words.length >= 2
      ? `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`.toUpperCase()
      : (words[0]?.slice(0, 2) || 'AP').toUpperCase();

  let hash = 0;
  for (let i = 0; i < cleaned.length; i++) hash = (hash * 31 + cleaned.charCodeAt(i)) >>> 0;
  return { text, className: MONOGRAM_PALETTE[hash % MONOGRAM_PALETTE.length]! };
}

export function formatHourLabel(hour: number, minute = 0): string {
  const h = ((Math.trunc(hour) % 24) + 24) % 24;
  const m = Math.max(0, Math.min(59, Math.trunc(minute)));
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatTimeLabel(hour: number, minute = 0): string {
  return formatHourLabel(hour, minute);
}

export function toTimeInputValue(hour: number, minute = 0): string {
  const h = ((Math.trunc(hour) % 24) + 24) % 24;
  const m = Math.max(0, Math.min(59, Math.trunc(minute)));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseTimeInputValue(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (Number.isNaN(hour) || Number.isNaN(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return { hour, minute };
}

export function getCountdownToHour(targetHour: number, timeZone: string, targetMinute = 0): string {
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: 'numeric',
      hour12: false,
    }).formatToParts(now);
    const curHour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
    const curMin = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    const curTotal = curHour * 60 + curMin;
    const tgtTotal = (((Math.trunc(targetHour) % 24) + 24) % 24) * 60 + Math.max(0, Math.min(59, Math.trunc(targetMinute)));
    let diff = tgtTotal - curTotal;
    if (diff <= 0) diff += 24 * 60;
    const h = Math.floor(diff / 60);
    const m = diff % 60;
    return h === 0 ? `in ${m}m` : `in ${h}h ${String(m).padStart(2, '0')}m`;
  } catch {
    return 'daily';
  }
}

export function formatWhatsAppHref(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `https://wa.me/91${digits}`;
  return `https://wa.me/${digits}`;
}

/** Plain sentence shown after sending: what went out, and why anything did not. */
export function describeSendResult(
  summary: Pick<
    EmailOutreachSendSummary,
    'sent' | 'failed' | 'skipped' | 'awaitingApproval' | 'notAppliedItems' | 'limitReached'
  >,
): string {
  const parts = [`${summary.sent} sent`];
  if (summary.failed > 0) parts.push(`${summary.failed} failed`);
  if (summary.skipped > 0) parts.push(`${summary.skipped} skipped`);
  if ((summary.awaitingApproval ?? 0) > 0) parts.push(`${summary.awaitingApproval} waiting for your approval`);
  const reasons = (summary.notAppliedItems ?? [])
    .filter((item) => item.reason && item.status !== 'deferred_cap')
    .slice(0, 2)
    .map((item) => `${item.company || item.email}: ${item.reason.replace(/\.$/, '')}.`);
  return [
    `${parts.join(', ')}.`,
    ...reasons,
    summary.limitReached ? 'You reached your daily limit; the rest can go tomorrow.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}
