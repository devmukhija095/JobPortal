import type { PlatformName } from '../types.js';
import type { DataStoreService } from './data-store.service.js';

export type SiteBackoffReason = 'captcha' | 'blocked';

export interface SiteBackoffEntry {
  platform: PlatformName;
  reason: SiteBackoffReason;
  hits: number;
  message: string;
  expiresAt: string;
  /** The page that asked for the human check. */
  url?: string;
}

const SIX_HOURS_MS = 6 * 3600_000;
const TWENTY_FOUR_HOURS_MS = 24 * 3600_000;

export function computeBackoffMs(hits: number): number {
  return hits <= 1 ? SIX_HOURS_MS : TWENTY_FOUR_HOURS_MS;
}

function backoffKey(userId: string, platform: PlatformName): string {
  return `backoff:${userId}:${platform}`;
}

function userBackoffPrefix(userId: string): string {
  return `backoff:${userId}:`;
}

function encodeOwner(reason: SiteBackoffReason, hits: number, message: string, url: string): string {
  return `${reason}:${hits}:${encodeURIComponent(message.slice(0, 140))}${url ? `:${encodeURIComponent(url)}` : ''}`;
}

function parseRecord(
  lockKey: string,
  ownerId: string,
  expiresAt: string,
  userId: string,
): SiteBackoffEntry | null {
  const prefix = userBackoffPrefix(userId);
  if (!lockKey.startsWith(prefix)) return null;
  const platform = lockKey.slice(prefix.length) as PlatformName;
  if (!platform) return null;
  const firstColon = ownerId.indexOf(':');
  const secondColon = firstColon >= 0 ? ownerId.indexOf(':', firstColon + 1) : -1;
  if (firstColon < 0 || secondColon < 0) return null;
  const rawReason = ownerId.slice(0, firstColon);
  const reason: SiteBackoffReason = rawReason === 'blocked' ? 'blocked' : 'captcha';
  const hits = Math.max(1, Number(ownerId.slice(firstColon + 1, secondColon)) || 1);
  const decode = (raw: string) => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  };
  const [message = '', url = ''] = ownerId.slice(secondColon + 1).split(':').map(decode);
  return { platform, reason, hits, message, expiresAt, ...(url ? { url } : {}) };
}

export async function getActiveSiteBackoff(
  store: DataStoreService,
  userId: string,
  platform: PlatformName,
  now: Date = new Date(),
): Promise<SiteBackoffEntry | null> {
  const rec = await store.getSchedulerRecord(backoffKey(userId, platform));
  if (!rec) return null;
  const expMs = new Date(rec.expiresAt).getTime();
  if (!Number.isFinite(expMs) || expMs <= now.getTime()) return null;
  return parseRecord(rec.lockKey, rec.ownerId, rec.expiresAt, userId);
}

export async function listActiveSiteBackoffs(
  store: DataStoreService,
  userId: string,
  now: Date = new Date(),
): Promise<SiteBackoffEntry[]> {
  const records = await store.listSchedulerRecordsByPrefix(userBackoffPrefix(userId));
  const nowMs = now.getTime();
  const entries: SiteBackoffEntry[] = [];
  for (const rec of records) {
    const expMs = new Date(rec.expiresAt).getTime();
    if (!Number.isFinite(expMs) || expMs <= nowMs) continue;
    const parsed = parseRecord(rec.lockKey, rec.ownerId, rec.expiresAt, userId);
    if (parsed) entries.push(parsed);
  }
  return entries.sort((a, b) => a.platform.localeCompare(b.platform));
}

export async function recordSiteBackoff(
  store: DataStoreService,
  userId: string,
  platform: PlatformName,
  reason: SiteBackoffReason,
  message: string,
  now: Date = new Date(),
  pageUrl = '',
): Promise<SiteBackoffEntry> {
  const key = backoffKey(userId, platform);
  const existing = await store.getSchedulerRecord(key);
  const parsedExisting = existing
    ? parseRecord(existing.lockKey, existing.ownerId, existing.expiresAt, userId)
    : null;
  const hits = (parsedExisting?.hits ?? 0) + 1;
  const durationMs = computeBackoffMs(hits);
  const expiresAt = new Date(now.getTime() + durationMs).toISOString();
  const url = /^https?:\/\//i.test(pageUrl) ? pageUrl.slice(0, 800) : '';
  const cleanMsg = message.trim() || 'Human verification check required.';
  await store.setSchedulerRecord(key, encodeOwner(reason, hits, cleanMsg, url), expiresAt);
  return { platform, reason, hits, message: cleanMsg, expiresAt, ...(url ? { url } : {}) };
}

export async function clearSiteBackoff(
  store: DataStoreService,
  userId: string,
  platform: PlatformName,
): Promise<void> {
  await store.deleteSchedulerRecord(backoffKey(userId, platform));
}
