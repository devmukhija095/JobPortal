import type { Page } from 'playwright';

export const CAPTCHA_IFRAME_SELECTORS = [
  'iframe[src*="google.com/recaptcha/api2/anchor"]:not([src*="size=invisible"])',
  'iframe[src*="google.com/recaptcha/api2/bframe"]',
  'iframe[src*="google.com/recaptcha/enterprise/anchor"]:not([src*="size=invisible"])',
  'iframe[src*="google.com/recaptcha/enterprise/bframe"]',
  'iframe[src*="recaptcha.net/recaptcha/api2/anchor"]:not([src*="size=invisible"])',
  'iframe[src*="recaptcha.net/recaptcha/api2/bframe"]',
  'iframe[src*="hcaptcha.com"]',
  'iframe[src*="challenges.cloudflare.com"]',
];

export const CAPTCHA_TOKEN_SELECTORS = [
  'textarea[name="g-recaptcha-response"]',
  'textarea[name="h-captcha-response"]',
  'textarea[name="cf-turnstile-response"]',
];

export type PortalGate =
  | { kind: 'none' }
  | { kind: 'captcha'; captchaType: 'visible' | 'challenge_page' | 'invisible'; reason: string }
  | { kind: 'login'; reason: string };

export interface PageSignals {
  url: string;
  title: string;
  bodyTextSample: string;
  hasVisibleCaptchaIframe: boolean;
  hasAnyCaptchaIframe: boolean;
  hasCaptchaTokenField: boolean;
  hasLoginForm: boolean;
  hasActiveFormOrPortalContent?: boolean;
}

const CHALLENGE_TEXT_PATTERNS = [
  /verify you are human/i,
  /just a moment\.\.\./i,
  /checking your browser/i,
  /attention required!\s*\|\s*cloudflare/i,
  /complete the security check/i,
  /unusual traffic from your computer/i,
  /i'm not a robot/i,
];

const ACCESS_DENIED_TEXT_PATTERNS = [
  /errors\.edgesuite\.net/i,
  /access\s+denied[\s\S]{0,240}you\s+don['’]t\s+have\s+permission\s+to\s+access/i,
  /you\s+don['’]t\s+have\s+permission\s+to\s+access\s+["']?https?:\/\//i,
  /access\s+denied[\s\S]{0,240}reference\s*#\s*[a-z0-9.]+/i,
];

export function isAccessDeniedGateReason(reason: string | null | undefined): boolean {
  return typeof reason === 'string' && /^access denied\b/i.test(reason.trim());
}

const LOGIN_URL_PATTERNS = [
  /naukri\.com\/nlogin/i,
  /secure\.indeed\.com\/auth/i,
  /linkedin\.com\/(login|authwall|checkpoint|uas\/login)/i,
  /workatastartup\.com\/login/i,
  /app\.weekday\.works\/login/i,
  /internshala\.com\/login/i,
  /iimjobs\.com\/.*login/i,
  /instahyre\.com\/login/i,
  /wellfound\.com\/login/i,
  /cutshort\.io\/login/i,
  /foundit\.in\/seeker\/login/i,
  /glassdoor\.[^/]+\/profile\/login/i,
  /shine\.com\/myshine\/login/i,
  /timesjobs\.com\/candidate\/login/i,
  /dice\.com\/dashboard\/login/i,
  /builtin\.com\/auth\/login/i,
  /ziprecruiter\.com\/authn\/login/i,
  /\/account\/login/i,
  /\/signin/i,
];

/** Pure classifier for testability: determines if a page is gated by CAPTCHA or login. */
export function classifyPortalSignals(signals: PageSignals): PortalGate {
  if (signals.hasVisibleCaptchaIframe) {
    return {
      kind: 'captcha',
      captchaType: 'visible',
      reason: 'Visible CAPTCHA widget detected on page. Complete it manually in the browser.',
    };
  }

  const combinedText = `${signals.title}\n${signals.bodyTextSample}`;
  if (ACCESS_DENIED_TEXT_PATTERNS.some((rx) => rx.test(combinedText))) {
    return {
      kind: 'captcha',
      captchaType: 'challenge_page',
      reason:
        'Access Denied / anti-bot block page detected (the site blocked this browser or server IP, e.g. Akamai EdgeSuite). Skip this job, open the external application URL directly, or run ApplyPilot locally.',
    };
  }
  if (CHALLENGE_TEXT_PATTERNS.some((rx) => rx.test(combinedText))) {
    return {
      kind: 'captcha',
      captchaType: 'challenge_page',
      reason: 'Anti-bot security challenge detected. Complete verification manually in the browser.',
    };
  }

  if ((signals.hasAnyCaptchaIframe || signals.hasCaptchaTokenField) && !signals.hasActiveFormOrPortalContent) {
    return {
      kind: 'captcha',
      captchaType: 'invisible',
      reason: 'CAPTCHA verification field detected on page. Please verify in the browser window.',
    };
  }

  if (LOGIN_URL_PATTERNS.some((rx) => rx.test(signals.url)) || signals.hasLoginForm) {
    return {
      kind: 'login',
      reason: 'Portal sign-in or OTP verification required. Sign in manually in the browser.',
    };
  }

  return { kind: 'none' };
}

/** Read-only page inspection to detect CAPTCHA or portal login walls. Never interacts with CAPTCHAs. */
export async function detectPortalGate(page: Page): Promise<PortalGate> {
  // Read in two calls sent together: this runs before every agent action, so one call per selector adds up.
  // The selectors also look inside open shadow roots.
  const captcha = page
    .evaluate(
      ({ iframeSelectors, tokenSelectors }) => {
        const roots: Array<Document | ShadowRoot> = [document];
        for (let i = 0; i < roots.length; i++) {
          for (const el of Array.from(roots[i]!.querySelectorAll('*'))) {
            if (el.shadowRoot) roots.push(el.shadowRoot);
          }
        }

        let hasVisibleCaptchaIframe = false;
        for (const sel of iframeSelectors) {
          let first: Element | null = null;
          for (const root of roots) {
            first = root.querySelector(sel);
            if (first) break;
          }
          if (!first) continue;
          const box = first.getBoundingClientRect();
          if (box.width <= 0 || box.height <= 0) continue;
          if (window.getComputedStyle(first).visibility !== 'visible') continue;
          if (/anchor/i.test(sel)) {
            const isRealCheckbox = !first.closest('.grecaptcha-badge') && box.width >= 200 && box.height >= 50;
            if (!isRealCheckbox) continue;
          }
          hasVisibleCaptchaIframe = true;
          break;
        }

        const anyIframe =
          'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="challenges.cloudflare"]';
        return {
          hasVisibleCaptchaIframe,
          hasAnyCaptchaIframe: roots.some((root) => root.querySelector(anyIframe) !== null),
          hasCaptchaTokenField: roots.some((root) => root.querySelector(tokenSelectors.join(', ')) !== null),
          title: document.title,
          bodyTextSample: (document.body?.innerText ?? '').slice(0, 2000),
        };
      },
      { iframeSelectors: CAPTCHA_IFRAME_SELECTORS, tokenSelectors: CAPTCHA_TOKEN_SELECTORS },
    )
    .catch(() => ({
      hasVisibleCaptchaIframe: false,
      hasAnyCaptchaIframe: false,
      hasCaptchaTokenField: false,
      title: '',
      bodyTextSample: '',
    }));

  const login = page
    .evaluate(() => {
      const pw = document.querySelector('input[type="password"]') as HTMLElement | null;
      const otp = document.querySelector('input[name*="otp" i], input[placeholder*="otp" i]') as HTMLElement | null;
      const visiblePwOrOtp = Boolean(
        (pw && pw.getBoundingClientRect().width > 0 && window.getComputedStyle(pw).visibility !== 'hidden') ||
          (otp && otp.getBoundingClientRect().width > 0 && window.getComputedStyle(otp).visibility !== 'hidden'),
      );

      const hasAuthenticatedNav = Boolean(
        document.querySelector(
          '#AccountMenu, [data-gnav-element-name="AccountMenu"], [aria-label="Account"], a[href*="logout" i], [class*="nI-gNb-drawer"], [data-testid="nav-settings"]',
        ),
      );

      const hasFileUpload = Boolean(document.querySelector('input[type="file"]'));
      const hasFullName = Boolean(
        document.querySelector('input[name*="full_name" i], input[name*="fullname" i], input[name="name" i]'),
      );
      const hasSmartApplyOrAppStep = Boolean(
        document.querySelector('#ia-container, [data-testid*="location-fields" i], [id*="location-fields" i], main [role="progressbar"]'),
      );

      const activeAppInputs = Array.from(
        document.querySelectorAll('input, select, textarea, [role="combobox"], [role="radio"], [role="checkbox"]'),
      ).filter((el) => {
        if (el.closest('header, nav, footer, [role="search"], #jobsearch, [class*="JobAlert" i], .grecaptcha-badge')) {
          return false;
        }
        const type = (el.getAttribute('type') || el.tagName).toLowerCase();
        if (type === 'hidden') return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width > 10 && r.height > 10;
      });

      const hasStepperButton = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]')).some(
        (el) => {
          if (el.closest('header, nav, footer')) return false;
          const r = el.getBoundingClientRect();
          if (r.width < 24 || r.height < 16) return false;
          const label = `${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`.trim();
          return /\b(continue|next(?:\s+step)?|review(?:\s+your\s+application)?|submit(?:\s+(?:your\s+)?application)?|save\s*(?:&|and)\s*continue|apply(?:\s+now)?)\b/i.test(
            label,
          );
        },
      );

      const bodyText = (document.body?.innerText ?? '').trim();
      const hasActiveFormOrPortalContent =
        activeAppInputs.length >= 2 ||
        (activeAppInputs.length >= 1 && hasStepperButton) ||
        hasSmartApplyOrAppStep ||
        (hasAuthenticatedNav && bodyText.length > 180) ||
        bodyText.length > 350;

      if (visiblePwOrOtp) {
        return { hasLoginForm: true, hasActiveFormOrPortalContent };
      }
      if (hasFileUpload || hasFullName || hasSmartApplyOrAppStep || hasAuthenticatedNav) {
        return { hasLoginForm: false, hasActiveFormOrPortalContent };
      }

      const textSample = bodyText.slice(0, 1800);
      const hasAuthHeading =
        /(ready to take the next step\?|create an account or sign in|sign in to apply|log in to apply|sign in to continue|sign in or create an account|log in to your account|continue with google[\s\S]{0,160}email address)/i.test(
          textSample,
        );
      if (!hasAuthHeading) {
        return { hasLoginForm: false, hasActiveFormOrPortalContent };
      }

      const emailOrPhoneInput = Array.from(
        document.querySelectorAll('input[type="email"], input[name*="email" i], input[name*="phone" i], input[name*="user" i]'),
      ).find((el) => {
        if (el.closest('footer, [class*="JobAlert" i]')) return false;
        const h = el as HTMLElement;
        return h.getBoundingClientRect().width > 0 && window.getComputedStyle(h).visibility !== 'hidden';
      });
      if (emailOrPhoneInput) {
        return { hasLoginForm: true, hasActiveFormOrPortalContent };
      }

      const oauthBtn = Array.from(document.querySelectorAll('button, a')).find((el) =>
        /(continue with google|continue with apple|sign in with google)/i.test(el.textContent || ''),
      ) as HTMLElement | undefined;
      const hasLoginForm = Boolean(
        oauthBtn && oauthBtn.getBoundingClientRect().width > 0 && window.getComputedStyle(oauthBtn).visibility !== 'hidden',
      );
      return { hasLoginForm, hasActiveFormOrPortalContent };
    })
    .catch(() => ({ hasLoginForm: false, hasActiveFormOrPortalContent: false }));

  const [captchaSignals, loginSignals] = await Promise.all([captcha, login]);
  return classifyPortalSignals({ url: page.url(), ...captchaSignals, ...loginSignals });
}

/** Passively checks whether a user-solved CAPTCHA token has appeared or the page navigated. */
export async function checkManualCaptchaCleared(page: Page, startUrl: string): Promise<boolean> {
  if (page.url() !== startUrl) {
    return true;
  }
  for (const sel of CAPTCHA_TOKEN_SELECTORS) {
    const loc = page.locator(sel);
    const count = await loc.count().catch(() => 0);
    if (count > 0) {
      const val = await loc.first()
        .evaluate((el) => (el as HTMLTextAreaElement).value ?? '')
        .catch(() => '');
      if (val.length > 20) {
        return true;
      }
    }
  }
  return false;
}
