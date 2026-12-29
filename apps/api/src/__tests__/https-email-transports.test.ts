import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildApp } from '../app.js';
import { defaultProfile } from '../services/data-store.helpers.js';
import {
  buildGmailAuthUrl,
  createBrevoApiTransport,
  createGmailApiTransport,
  signGmailOAuthState,
  verifyGmailOAuthState,
} from '../services/https-mail.service.js';

test('Gmail OAuth state signing rejects tampered or expired tokens', () => {
  const t0 = Date.now();
  const state = signGmailOAuthState('user-123', t0);
  assert.equal(verifyGmailOAuthState(state, t0 + 1000), 'user-123');
  assert.equal(verifyGmailOAuthState(state + 'x', t0 + 1000), null);
  assert.equal(verifyGmailOAuthState(state, t0 + 20 * 60_000), null);

  const authUrl = buildGmailAuthUrl({
    clientId: '123.apps.googleusercontent.com',
    redirectUri: 'https://applypilot.up.railway.app/api/outreach/gmail/callback',
    state,
  });
  const parsed = new URL(authUrl);
  assert.equal(parsed.origin, 'https://accounts.google.com');
  assert.equal(parsed.searchParams.get('client_id'), '123.apps.googleusercontent.com');
  assert.equal(parsed.searchParams.get('access_type'), 'offline');
  assert.equal(parsed.searchParams.get('prompt'), 'consent');
  assert.match(parsed.searchParams.get('scope') ?? '', /gmail\.send/);
});

test('Gmail API transport sends RFC-2822 MIME with PDF attachment over HTTPS port 443', async () => {
  const calls: Array<{ url: string; headers?: Record<string, string>; body?: string }> = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({
      url,
      headers: init?.headers as Record<string, string> | undefined,
      body,
    });
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'ya29.test-token', expires_in: 3600 }), {
        status: 200,
      });
    }
    if (url.includes('gmail/v1/users/me/profile')) {
      return new Response(JSON.stringify({ emailAddress: 'dev@gmail.com' }), { status: 200 });
    }
    if (url.includes('gmail/v1/users/me/messages/send')) {
      return new Response(JSON.stringify({ id: 'gmail-msg-1' }), { status: 200 });
    }
    return new Response('unexpected', { status: 404 });
  }) as typeof fetch;

  const transport = createGmailApiTransport({
    clientId: 'cid',
    clientSecret: 'csec',
    refreshToken: 'rtok',
    fetchFn,
  });

  assert.equal(await transport.verify(), true);
  const res = await transport.sendMail({
    from: '"Dev Mukhija" <dev@gmail.com>',
    to: 'hr@acme.io',
    replyTo: 'dev@gmail.com',
    subject: 'Full Stack Developer Application',
    text: 'Hello hiring team!',
    inReplyTo: '<prev@acme.io>',
    attachments: [
      { filename: 'resume.pdf', content: Buffer.from('%PDF-1.4 fake'), contentType: 'application/pdf' },
    ],
  });
  assert.equal(res.messageId, '<gmail-msg-1@gmail.api>');

  const sendCall = calls.find((c) => c.url.includes('messages/send'));
  assert.ok(sendCall);
  assert.equal(sendCall.headers?.Authorization, 'Bearer ya29.test-token');
  const payload = JSON.parse(sendCall.body ?? '{}') as { raw?: string };
  assert.ok(payload.raw);
  const decoded = Buffer.from(payload.raw, 'base64url').toString('utf8');
  assert.match(decoded, /To: hr@acme\.io/);
  assert.match(decoded, /Subject: Full Stack Developer Application/);
  assert.match(decoded, /In-Reply-To: <prev@acme\.io>/);
  assert.match(decoded, /resume\.pdf/);
  assert.match(decoded, /Hello hiring team!/);
});

test('Brevo HTTPS API transport verifies account and sends email with attachment over port 443', async () => {
  const calls: Array<{ url: string; headers?: Record<string, string>; body?: string }> = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    calls.push({
      url,
      headers: init?.headers as Record<string, string> | undefined,
      body,
    });
    if (url.endsWith('/v3/account')) {
      return new Response(JSON.stringify({ email: 'dev@gmail.com' }), { status: 200 });
    }
    if (url.endsWith('/v3/smtp/email')) {
      return new Response(JSON.stringify({ messageId: '<brevo-42@relay>' }), { status: 201 });
    }
    return new Response('unexpected', { status: 404 });
  }) as typeof fetch;

  const transport = createBrevoApiTransport({ apiKey: 'xkeysib-test-123', fetchFn });
  assert.equal(await transport.verify(), true);
  const res = await transport.sendMail({
    from: '"Dev Mukhija" <dev@gmail.com>',
    to: 'talent@beta.io',
    replyTo: 'dev@gmail.com',
    subject: 'React Developer',
    text: 'Attached is my resume.',
    attachments: [
      { filename: 'dev.pdf', content: Buffer.from('pdf-bytes'), contentType: 'application/pdf' },
    ],
  });
  assert.equal(res.messageId, '<brevo-42@relay>');

  const sendCall = calls.find((c) => c.url.endsWith('/v3/smtp/email'));
  assert.ok(sendCall);
  assert.equal(sendCall.headers?.['api-key'], 'xkeysib-test-123');
  const parsed = JSON.parse(sendCall.body ?? '{}') as {
    sender: { name?: string; email: string };
    to: Array<{ email: string }>;
    attachment: Array<{ name: string; content: string }>;
  };
  assert.equal(parsed.sender.email, 'dev@gmail.com');
  assert.equal(parsed.sender.name, 'Dev Mukhija');
  assert.equal(parsed.to[0]!.email, 'talent@beta.io');
  assert.equal(parsed.attachment[0]!.name, 'dev.pdf');
  assert.equal(Buffer.from(parsed.attachment[0]!.content, 'base64').toString('utf8'), 'pdf-bytes');
});

test('End-to-end API flow saves encrypted Gmail/Brevo settings, never leaks secrets, and sends via HTTPS', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-https-mail-'));
  const sentUrls: string[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    const url = String(input);
    sentUrls.push(url);
    if (url.includes('api.brevo.com/v3/account')) {
      return new Response(JSON.stringify({ email: 'dev@gmail.com' }), { status: 200 });
    }
    if (url.includes('api.brevo.com/v3/smtp/email')) {
      return new Response(JSON.stringify({ messageId: '<e2e-brevo@relay>' }), { status: 201 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'ya29.e2e', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('gmail/v1/users/me/profile')) {
      return new Response(JSON.stringify({ emailAddress: 'dev@gmail.com' }), { status: 200 });
    }
    if (url.includes('gmail/v1/users/me/messages/send')) {
      return new Response(JSON.stringify({ id: 'e2e-gmail-1' }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  const { app, store } = await buildApp({
    logger: false,
    dataDir,
    fetchFn,
    mxResolver: async () => [{ exchange: 'mx.example.com', priority: 10 }],
  });

  try {
    const { user } = await store.signUp('https-mail@example.com', 'password123');
    assert.ok(user);
    const headers = { Authorization: `Bearer ${user.accessToken}` };

    const profile = defaultProfile(user.id, user.email);
    profile.fullName = 'Dev Mukhija';
    profile.preferredRoles = ['Full Stack Developer'];
    profile.skills = ['React', 'Node.js'];
    profile.yearsExperience = 1;
    profile.location = 'Pune, India';
    profile.country = 'India';
    await store.upsertProfile(user, profile);

    // 1. Save Brevo API key (never leaked back in plaintext!)
    const saveBrevo = await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        emailTransport: 'brevo_api',
        brevoApiKey: 'xkeysib-super-secret-value',
        fromName: 'Dev Mukhija',
        fromEmail: 'dev@gmail.com',
        attachResume: false,
        preflightMxEnabled: false,
      },
    });
    assert.equal(saveBrevo.statusCode, 200);
    const brevoSettings = saveBrevo.json().settings;
    assert.equal(brevoSettings.emailTransport, 'brevo_api');
    assert.equal(brevoSettings.hasBrevoApiKey, true);
    assert.equal(brevoSettings.isConfigured, true);
    assert.ok(!JSON.stringify(brevoSettings).includes('xkeysib-super-secret-value'));

    // Verify Brevo endpoint works
    const testBrevo = await app.inject({
      method: 'POST',
      url: '/api/outreach/settings/test',
      headers,
      payload: { emailTransport: 'brevo_api' },
    });
    assert.equal(testBrevo.statusCode, 200);
    assert.equal(testBrevo.json().ok, true);

    // Send approved item through Brevo HTTPS API (no SMTP!)
    const item = await store.createEmailOutreachItems(user.id, [
      {
        platform: 'linkedin',
        sourceType: 'linkedin_post',
        sourceUrl: 'https://linkedin.com/posts/1',
        sourceSnippet: 'Hiring Full Stack Developer',
        recipientEmail: 'hr@example.com',
        recipientName: '',
        company: 'Acme',
        role: 'Full Stack Developer',
        location: 'Pune',
        contactPhone: '',
        subject: 'App',
        body: 'Hi',
        usedLlm: false,
        matchScore: 85,
        matchReasons: ['Matches'],
        status: 'approved',
      },
    ]);
    const sendRes = await app.inject({
      method: 'POST',
      url: '/api/outreach/send',
      headers,
      payload: { itemIds: [item.added[0]!.id], skipDelay: true },
    });
    assert.equal(sendRes.statusCode, 200);
    assert.equal(sendRes.json().sent, 1);
    assert.ok(sentUrls.some((u) => u.includes('api.brevo.com/v3/smtp/email')));

    // 2. Configure Gmail API credentials and verify OAuth auth-url + callback
    const saveGmail = await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        emailTransport: 'gmail_api',
        gmailClientId: '123.apps.googleusercontent.com',
        gmailClientSecret: 'GOCSPX-top-secret',
        fromEmail: 'dev@gmail.com',
      },
    });
    assert.equal(saveGmail.statusCode, 200);
    assert.ok(!JSON.stringify(saveGmail.json().settings).includes('GOCSPX-top-secret'));

    const authUrlRes = await app.inject({
      method: 'GET',
      url: '/api/outreach/gmail/auth-url',
      headers,
    });
    assert.equal(authUrlRes.statusCode, 200);
    assert.match(authUrlRes.json().authUrl, /accounts\.google\.com/);
    const state = new URL(authUrlRes.json().authUrl).searchParams.get('state')!;
    assert.ok(state);

    // Tampered state must be rejected cleanly
    const badCb = await app.inject({
      method: 'GET',
      url: '/api/outreach/gmail/callback?code=abc&state=tampered',
    });
    assert.equal(badCb.statusCode, 302);
    assert.match(badCb.headers.location ?? '', /gmail_error=/);

    // Save refresh token manually & verify Gmail API works
    const saveRt = await app.inject({
      method: 'PUT',
      url: '/api/outreach/settings',
      headers,
      payload: {
        gmailRefreshToken: '1//0g-refresh-token',
      },
    });
    assert.equal(saveRt.statusCode, 200);
    assert.equal(saveRt.json().settings.hasGmailRefreshToken, true);
    assert.equal(saveRt.json().settings.isConfigured, true);
    assert.ok(!JSON.stringify(saveRt.json().settings).includes('1//0g-refresh-token'));

    const testGmail = await app.inject({
      method: 'POST',
      url: '/api/outreach/settings/test',
      headers,
      payload: { emailTransport: 'gmail_api' },
    });
    assert.equal(testGmail.statusCode, 200);
    assert.equal(testGmail.json().ok, true);
  } finally {
    await app.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});
