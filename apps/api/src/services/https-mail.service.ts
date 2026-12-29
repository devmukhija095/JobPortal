import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import type { DecryptedEmailOutreachSettings, EmailTransportType } from '../types.js';
import { deriveSecretKey } from './data-store.helpers.js';
import type { MailTransport, OutreachMailMessage } from './email-outreach.service.js';

const GMAIL_OAUTH_STATE_TTL_MS = 15 * 60_000;

export function resolveGmailRedirectUri(requestOrigin?: string): string {
  if (env.GMAIL_OAUTH_REDIRECT_URI) return env.GMAIL_OAUTH_REDIRECT_URI;
  const base =
    (requestOrigin || '').trim().replace(/\/+$/, '') ||
    (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '') ||
    (env.WEB_URL.split(',')[0]?.trim().replace(/\/+$/, '') ?? '');
  return `${base || 'http://localhost:4000'}/api/outreach/gmail/callback`;
}

export function signGmailOAuthState(userId: string, nowMs = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, iat: nowMs }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', deriveSecretKey())
    .update(`gmail-oauth:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyGmailOAuthState(state: string, nowMs = Date.now()): string | null {
  const [payload, sig] = String(state || '').split('.');
  if (!payload || !sig) return null;
  const expected = crypto
    .createHmac('sha256', deriveSecretKey())
    .update(`gmail-oauth:${payload}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
      iat?: number;
    };
    if (!parsed.uid || typeof parsed.iat !== 'number') return null;
    if (nowMs - parsed.iat > GMAIL_OAUTH_STATE_TTL_MS || parsed.iat > nowMs + 60_000) return null;
    return parsed.uid;
  } catch {
    return null;
  }
}

export function buildGmailAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', params.clientId.trim());
  u.searchParams.set('redirect_uri', params.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly email');
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('include_granted_scopes', 'true');
  u.searchParams.set('state', params.state);
  return u.toString();
}

async function readGoogleError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as {
      error_description?: string;
      error?: string | { message?: string };
    };
    if (typeof data.error_description === 'string' && data.error_description) {
      return data.error_description;
    }
    if (typeof data.error === 'string' && data.error) {
      return data.error;
    }
    if (data.error && typeof data.error === 'object' && typeof data.error.message === 'string') {
      return data.error.message;
    }
  } catch {
    // ignore body parse failure
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function exchangeGmailAuthCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchFn?: typeof fetch;
}): Promise<{ refreshToken: string; accessToken: string; email: string }> {
  const fetchFn = params.fetchFn ?? fetch;
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId.trim(),
    client_secret: params.clientSecret.trim(),
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
  });
  const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(12_000),
  });
  if (!tokenRes.ok) {
    throw new Error(await readGoogleError(tokenRes, 'Google OAuth token exchange failed'));
  }
  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
  };
  const accessToken = String(tokenJson.access_token ?? '').trim();
  const refreshToken = String(tokenJson.refresh_token ?? '').trim();
  if (!accessToken || !refreshToken) {
    throw new Error(
      'Google did not return a refresh token. Disconnect ApplyPilot in Google Account permissions and reconnect with consent.',
    );
  }

  let email = '';
  const profileRes = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (profileRes.ok) {
    const profileJson = (await profileRes.json()) as { emailAddress?: string };
    email = String(profileJson.emailAddress ?? '').trim();
  }
  return { refreshToken, accessToken, email };
}

function parseDisplayAndEmail(raw: string): { name?: string; email: string } {
  const s = (raw || '').trim();
  const match = s.match(/^(?:"?([^"<]+?)"?\s*)?<([^>]+)>$/);
  if (match?.[2]) {
    const name = match[1]?.trim();
    return name ? { name, email: match[2].trim() } : { email: match[2].trim() };
  }
  return { email: s };
}

async function compileRawMime(message: OutreachMailMessage): Promise<string> {
  const composer = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'unix',
  });
  const compiled = await composer.sendMail({
    from: message.from,
    to: message.to,
    replyTo: message.replyTo,
    subject: message.subject,
    text: message.text,
    inReplyTo: message.inReplyTo,
    references: message.references,
    attachments: message.attachments,
  });
  const rawBuf = Buffer.isBuffer(compiled.message)
    ? compiled.message
    : Buffer.from(String(compiled.message ?? ''), 'utf8');
  return rawBuf.toString('base64url');
}

export function createGmailApiTransport(config: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetchFn?: typeof fetch;
}): MailTransport {
  const fetchFn = config.fetchFn ?? fetch;
  let cachedToken = '';
  let expiresAtMs = 0;

  const getAccessToken = async (): Promise<string> => {
    if (cachedToken && Date.now() < expiresAtMs - 30_000) {
      return cachedToken;
    }
    const body = new URLSearchParams({
      client_id: config.clientId.trim(),
      client_secret: config.clientSecret.trim(),
      refresh_token: config.refreshToken.trim(),
      grant_type: 'refresh_token',
    });
    const res = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      throw new Error(await readGoogleError(res, 'Gmail OAuth token refresh failed'));
    }
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    const token = String(json.access_token ?? '').trim();
    if (!token) {
      throw new Error('Gmail OAuth did not return an access token.');
    }
    cachedToken = token;
    expiresAtMs = Date.now() + Math.max(60, Number(json.expires_in ?? 3600)) * 1000;
    return token;
  };

  return {
    async verify() {
      const token = await getAccessToken();
      const res = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        throw new Error(await readGoogleError(res, 'Gmail API verification failed'));
      }
      return true;
    },
    async sendMail(message) {
      const token = await getAccessToken();
      const raw = await compileRawMime(message);
      const res = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        throw new Error(await readGoogleError(res, 'Gmail API send failed'));
      }
      const data = (await res.json()) as { id?: string };
      return { messageId: data.id ? `<${data.id}@gmail.api>` : undefined };
    },
    close() {},
  };
}

export function createBrevoApiTransport(config: {
  apiKey: string;
  fetchFn?: typeof fetch;
}): MailTransport {
  const fetchFn = config.fetchFn ?? fetch;
  const apiKey = config.apiKey.trim();

  const readBrevoError = async (res: Response, fallback: string): Promise<string> => {
    try {
      const json = (await res.json()) as { message?: string; code?: string };
      if (json.message) return `${fallback}: ${json.message}`;
    } catch {
      // ignore parse failure
    }
    return `${fallback} (HTTP ${res.status})`;
  };

  return {
    async verify() {
      const res = await fetchFn('https://api.brevo.com/v3/account', {
        headers: { 'api-key': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        throw new Error(await readBrevoError(res, 'Brevo API verification failed'));
      }
      return true;
    },
    async sendMail(message) {
      const sender = parseDisplayAndEmail(message.from);
      const recipient = parseDisplayAndEmail(message.to);
      const replyTo = message.replyTo ? parseDisplayAndEmail(message.replyTo) : undefined;
      const headers: Record<string, string> = {};
      if (message.inReplyTo) headers['In-Reply-To'] = message.inReplyTo;
      if (message.references) {
        headers.References = Array.isArray(message.references)
          ? message.references.join(' ')
          : message.references;
      }

      const payload: Record<string, unknown> = {
        sender,
        to: [recipient],
        subject: message.subject,
        textContent: message.text,
      };
      if (replyTo) payload.replyTo = replyTo;
      if (Object.keys(headers).length > 0) payload.headers = headers;
      if (message.attachments && message.attachments.length > 0) {
        payload.attachment = message.attachments.map((att) => ({
          name: att.filename,
          content: att.content.toString('base64'),
        }));
      }

      const res = await fetchFn('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        throw new Error(await readBrevoError(res, 'Brevo API send failed'));
      }
      const data = (await res.json()) as { messageId?: string };
      return { messageId: data.messageId ? String(data.messageId) : undefined };
    },
    close() {},
  };
}

export function isHttpsEmailTransport(transport?: EmailTransportType): boolean {
  return transport === 'gmail_api' || transport === 'brevo_api';
}

export function createHttpsTransportFromSettings(
  settings: Partial<DecryptedEmailOutreachSettings> & { emailTransport?: EmailTransportType },
  options: { fetchFn?: typeof fetch } = {},
): MailTransport | null {
  if (settings.emailTransport === 'gmail_api') {
    const clientId = (settings.gmailClientId || env.GMAIL_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = (settings.gmailClientSecret || env.GMAIL_OAUTH_CLIENT_SECRET || '').trim();
    const refreshToken = (settings.gmailRefreshToken || '').trim();
    if (!clientId || !clientSecret || !refreshToken) {
      throw new Error('Gmail API requires Client ID, Client Secret, and a connected Refresh Token.');
    }
    return createGmailApiTransport({
      clientId,
      clientSecret,
      refreshToken,
      fetchFn: options.fetchFn,
    });
  }
  if (settings.emailTransport === 'brevo_api') {
    const apiKey = (settings.brevoApiKey || '').trim();
    if (!apiKey) {
      throw new Error('Brevo API requires an API key (xkeysib-...).');
    }
    return createBrevoApiTransport({ apiKey, fetchFn: options.fetchFn });
  }
  return null;
}
