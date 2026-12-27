import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { chromium, type Browser } from 'playwright';
import { getChromiumLaunchArgs, resolveChromiumChannels } from '../config/env.js';
import { detectPortalGate } from '../services/captcha-detector.js';

/** Pages and the stop each must cause. "none" means the agent may go on. */
const GATE_PAGES: Record<string, { path?: string; html: string; kind: 'none' | 'login' | 'captcha' }> = {
  'job form': { html: '<h1>Apply</h1><form><label>Name <input name="name"></label><button>Next</button></form>', kind: 'none' },
  'sign-in page': {
    path: '/login',
    html: '<h1>Sign in</h1><form><input type="email" name="email"><input type="password" name="pw"><button>Sign in</button></form>',
    kind: 'login',
  },
  'visible reCAPTCHA': {
    html: '<h1>Apply</h1><div class="g-recaptcha" style="width:304px;height:78px"><iframe title="reCAPTCHA" src="/recaptcha/api2/anchor" width="304" height="78"></iframe></div>',
    kind: 'captcha',
  },
  'reCAPTCHA picture task': {
    html: '<h1>Apply</h1><iframe title="recaptcha challenge expires in two minutes" src="/recaptcha/api2/bframe" width="400" height="580"></iframe>',
    kind: 'captcha',
  },
  'hCaptcha box': {
    html: '<h1>Apply</h1><div class="h-captcha" style="width:303px;height:78px"><iframe src="/hcaptcha.com/captcha" width="303" height="78"></iframe></div>',
    kind: 'captcha',
  },
  'Cloudflare check': {
    html: '<title>Just a moment...</title><h1>Checking your browser</h1><p>Verify you are human by completing the action below.</p><div class="cf-turnstile" style="width:300px;height:65px"></div>',
    kind: 'captcha',
  },
  'hidden reCAPTCHA badge': {
    html: '<h1>Apply</h1><form><input name="name"></form><div class="grecaptcha-badge" style="visibility:hidden;width:256px;height:60px"></div>',
    kind: 'none',
  },
  'word captcha in a job text': { html: '<h1>Engineer</h1><p>You will work on our captcha product and login systems.</p>', kind: 'none' },
};

test('sign-in pages and robot checks stop the agent, normal pages do not', async () => {
  let html = '';
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(/recaptcha|hcaptcha/.test(req.url!) ? '<p>box</p>' : html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  let browser: Browser | null = null;
  for (const channel of resolveChromiumChannels()) {
    browser = await chromium.launch({ headless: true, channel, args: getChromiumLaunchArgs() }).catch(() => null);
    if (browser) break;
  }
  assert.ok(browser, 'no browser to test with');
  try {
    const page = await browser.newPage();
    const found: Record<string, string> = {};
    const expected: Record<string, string> = {};
    for (const [name, example] of Object.entries(GATE_PAGES)) {
      html = example.html;
      await page.goto(`http://127.0.0.1:${port}${example.path ?? '/apply'}`);
      found[name] = (await detectPortalGate(page)).kind;
      expected[name] = example.kind;
    }
    assert.deepEqual(found, expected);
  } finally {
    await browser.close();
    server.close();
  }
});
