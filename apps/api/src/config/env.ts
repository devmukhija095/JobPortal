import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load repository root .env when running from apps/api or root
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
dotenv.config({ path: path.join(REPO_ROOT, '.env') });

const railwayPublicDomain = (process.env.RAILWAY_PUBLIC_DOMAIN ?? '').trim();
const resolvedWebUrl =
  (process.env.WEB_URL ?? '').trim() ||
  (railwayPublicDomain ? `https://${railwayPublicDomain}` : 'http://localhost:5173');
const resolvedLocalDataDir =
  (process.env.LOCAL_DATA_DIR ?? process.env.RAILWAY_VOLUME_MOUNT_PATH ?? '').trim() ||
  path.resolve(__dirname, '..', '..', '.local-data');

export const ALLOWED_WEB_ORIGINS = new Set<string>(
  [
    ...resolvedWebUrl
      .split(',')
      .map((entry) => entry.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    ...(railwayPublicDomain ? [`https://${railwayPublicDomain}`] : []),
  ],
);

const rawMaxParallel = Number(process.env.MAX_PARALLEL_JOBS ?? '');
const defaultMaxParallel = hasDesktopDisplay() ? 10 : 3;

export const DEV_LOCAL_AUTH_SECRET = 'jobportal-local-dev-secret-2026';

export function resolveLocalAuthSecret(nodeEnv: string | undefined, rawSecret: string | undefined): string {
  const trimmed = (rawSecret ?? '').trim();
  if (trimmed) return trimmed;
  if (nodeEnv === 'production') {
    throw new Error('LOCAL_AUTH_SECRET must be set in production');
  }
  return DEV_LOCAL_AUTH_SECRET;
}

export const env = {
  PORT: Number(process.env.PORT ?? 4000),
  WEB_URL: resolvedWebUrl,
  RAILWAY_PUBLIC_DOMAIN: railwayPublicDomain,
  SUPABASE_URL: (process.env.SUPABASE_URL ?? '').trim(),
  SUPABASE_ANON_KEY: (process.env.SUPABASE_ANON_KEY ?? '').trim(),
  SUPABASE_SERVICE_ROLE_KEY: (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim(),
  SUPABASE_RESUME_BUCKET: (process.env.SUPABASE_RESUME_BUCKET ?? 'resumes').trim(),
  DATABASE_URL: (process.env.DATABASE_URL ?? '').trim(),
  LOCAL_AUTH_SECRET: resolveLocalAuthSecret(process.env.NODE_ENV, process.env.LOCAL_AUTH_SECRET),
  PLAYWRIGHT_HEADLESS: process.env.PLAYWRIGHT_HEADLESS === 'true',
  BROWSER_CHANNEL: (process.env.BROWSER_CHANNEL ?? 'chrome').trim(),
  HUMAN_WAIT_SECONDS: Number(process.env.HUMAN_WAIT_SECONDS ?? 300),
  DEFAULT_APPLY_DELAY_SECONDS: Number(process.env.DEFAULT_APPLY_DELAY_SECONDS ?? 10),
  MAX_PARALLEL_JOBS:
    Number.isFinite(rawMaxParallel) && rawMaxParallel >= 1
      ? Math.min(Math.round(rawMaxParallel), 10)
      : defaultMaxParallel,
  LOCAL_DATA_DIR: resolvedLocalDataDir,
  GMAIL_OAUTH_CLIENT_ID: (process.env.GMAIL_OAUTH_CLIENT_ID ?? '').trim(),
  GMAIL_OAUTH_CLIENT_SECRET: (process.env.GMAIL_OAUTH_CLIENT_SECRET ?? '').trim(),
  GMAIL_OAUTH_REDIRECT_URI: (process.env.GMAIL_OAUTH_REDIRECT_URI ?? '').trim(),
};

export function isSupabaseConfigured(): boolean {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY);
}

export function isPostgresConfigured(): boolean {
  return Boolean(env.DATABASE_URL);
}

/** Whether the current host has a desktop display available for non-headless browser windows. */
export function hasDesktopDisplay(): boolean {
  return process.platform !== 'linux' || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
}

/** Returns Chromium launch flags safe and tuned for both desktop and Linux Docker/Railway containers. */
export function getChromiumLaunchArgs(extra: string[] = []): string[] {
  const perfAndStealthFlags = [
    '--disable-blink-features=AutomationControlled',
    '--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    '--no-default-browser-check',
    '--no-first-run',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ];
  const containerFlags =
    process.platform === 'linux'
      ? [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--disable-software-rasterizer',
          '--disable-extensions',
          '--disable-background-networking',
          '--disable-default-apps',
          '--disable-component-update',
          '--disable-domain-reliability',
          '--renderer-process-limit=2',
        ]
      : [];
  return Array.from(new Set([...perfAndStealthFlags, ...extra, ...containerFlags]));
}

/** Ordered list of Playwright Chromium channels (`'chromium'` prefers full headless Chrome over headless-shell). */
export function resolveChromiumChannels(): Array<string | undefined> {
  const raw = env.BROWSER_CHANNEL
    ? [env.BROWSER_CHANNEL, 'chromium', 'chrome', 'msedge', '']
    : ['chromium', '', 'chrome', 'msedge'];
  return Array.from(new Set(raw)).map((channel) => (channel ? channel : undefined));
}
