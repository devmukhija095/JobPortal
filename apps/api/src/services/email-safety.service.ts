import dns from 'node:dns/promises';

const COMMON_DOMAIN_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yahoo.co': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'icloud.con': 'icloud.com',
  'protonmal.com': 'protonmail.com',
  'rediffmal.com': 'rediffmail.com',
};

export interface EmailTypoCheck {
  hasTypo: boolean;
  domain: string;
  suggestion: string | null;
}

export function detectEmailTypo(email: string): EmailTypoCheck {
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { hasTypo: true, domain: '', suggestion: null };
  }
  const [local, domain] = parts;
  const fixedDomain = COMMON_DOMAIN_TYPOS[domain];
  if (fixedDomain) {
    return {
      hasTypo: true,
      domain,
      suggestion: `${local}@${fixedDomain}`,
    };
  }
  return { hasTypo: false, domain, suggestion: null };
}

export type MxResolver = (domain: string) => Promise<Array<{ exchange: string; priority: number }>>;

export interface EmailPreflightResult {
  ok: boolean;
  email: string;
  domain: string;
  reason: string;
  suggestion?: string | null;
  mxChecked: boolean;
}

const mxCache = new Map<string, { ok: boolean; expiresAt: number; reason: string }>();

export async function verifyEmailPreflight(
  rawEmail: string,
  options: {
    checkMx?: boolean;
    mxResolver?: MxResolver;
    timeoutMs?: number;
  } = {},
): Promise<EmailPreflightResult> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) {
    return {
      ok: false,
      email,
      domain: '',
      reason: 'Invalid email address syntax.',
      mxChecked: false,
    };
  }

  const typo = detectEmailTypo(email);
  if (typo.hasTypo) {
    return {
      ok: false,
      email,
      domain: typo.domain,
      reason: typo.suggestion
        ? `Possible typo in email domain (did you mean ${typo.suggestion}?).`
        : 'Invalid email domain.',
      suggestion: typo.suggestion,
      mxChecked: false,
    };
  }

  if (options.checkMx === false) {
    return { ok: true, email, domain: typo.domain, reason: 'Syntax OK.', mxChecked: false };
  }

  const now = Date.now();
  const cached = mxCache.get(typo.domain);
  if (cached && cached.expiresAt > now) {
    return {
      ok: cached.ok,
      email,
      domain: typo.domain,
      reason: cached.reason,
      mxChecked: true,
    };
  }

  const resolver = options.mxResolver ?? ((d) => dns.resolveMx(d));
  const timeoutMs = Math.max(500, options.timeoutMs ?? 4_000);

  try {
    const records = await Promise.race([
      resolver(typo.domain),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('MX lookup timeout')), timeoutMs),
      ),
    ]);
    const valid = Array.isArray(records) && records.some((r) => Boolean(r?.exchange?.trim()));
    const result = valid
      ? { ok: true, reason: 'Valid mail server (MX found).' }
      : { ok: false, reason: `Domain ${typo.domain} has no MX mail records.` };
    mxCache.set(typo.domain, { ...result, expiresAt: now + 6 * 3_600_000 });
    return { ...result, email, domain: typo.domain, mxChecked: true };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code ?? '';
    // Definitive DNS absence blocks bounce; transient timeouts fail open safely
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN') {
      const reason = `Domain ${typo.domain} cannot receive email (${code}).`;
      mxCache.set(typo.domain, { ok: false, reason, expiresAt: now + 3_600_000 });
      return { ok: false, email, domain: typo.domain, reason, mxChecked: true };
    }
    return {
      ok: true,
      email,
      domain: typo.domain,
      reason: 'MX check skipped due to transient DNS timeout.',
      mxChecked: false,
    };
  }
}

export function clearMxCache(): void {
  mxCache.clear();
}

// ---- Warm-up Ramp & Preferred Send Window ----

export function computeEffectiveDailyCap(params: {
  dailyLimit: number;
  warmupEnabled: boolean;
  warmupStartCap?: number;
  warmupStepPerDay?: number;
  firstSentAtIso?: string | null;
  now?: Date;
}): { effectiveCap: number; warmupDay: number; ramping: boolean } {
  const maxCap = Math.max(1, Math.min(200, Math.round(params.dailyLimit || 20)));
  if (!params.warmupEnabled) {
    return { effectiveCap: maxCap, warmupDay: 0, ramping: false };
  }
  const startCap = Math.max(1, Math.min(maxCap, Math.round(params.warmupStartCap ?? 5)));
  const step = Math.max(1, Math.min(50, Math.round(params.warmupStepPerDay ?? 3)));
  if (!params.firstSentAtIso) {
    return { effectiveCap: startCap, warmupDay: 1, ramping: startCap < maxCap };
  }
  const firstMs = new Date(params.firstSentAtIso).getTime();
  if (Number.isNaN(firstMs)) {
    return { effectiveCap: startCap, warmupDay: 1, ramping: startCap < maxCap };
  }
  const nowMs = (params.now ?? new Date()).getTime();
  const daysElapsed = Math.max(0, Math.floor((nowMs - firstMs) / 86_400_000));
  const cap = Math.min(maxCap, startCap + daysElapsed * step);
  return { effectiveCap: cap, warmupDay: daysElapsed + 1, ramping: cap < maxCap };
}

export function isInsidePreferredSendWindow(params: {
  enabled: boolean;
  currentHour: number;
  currentMinute?: number;
  startHour: number;
  startMinute?: number;
  endHour: number;
  endMinute?: number;
}): boolean {
  if (!params.enabled) return true;
  const wrap = (h: number, m = 0) => {
    const mins = Math.trunc(h) * 60 + Math.trunc(m);
    return ((mins % 1440) + 1440) % 1440;
  };
  const nowMin = wrap(params.currentHour, params.currentMinute ?? 0);
  const startMin = wrap(params.startHour, params.startMinute ?? 0);
  const endMin = wrap(params.endHour, params.endMinute ?? 0);
  if (startMin === endMin) return true;
  if (startMin < endMin) return nowMin >= startMin && nowMin < endMin;
  return nowMin >= startMin || nowMin < endMin;
}

// ---- Salary / Compensation Band Guardrail ----

export interface ParsedSalaryEstimate {
  currency: 'INR' | 'USD';
  minAnnual: number;
  maxAnnual: number;
  raw: string;
}

export function parseSalaryEstimate(text: string): ParsedSalaryEstimate | null {
  if (!text) return null;

  // INR LPA patterns: "12-18 LPA", "₹15 LPA", "10 Lakhs per annum"
  const lpaRange = text.match(
    /(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:[-–to]+)\s*(\d{1,3}(?:\.\d+)?)\s*(?:lpa|lakhs?\s*(?:per\s+annum|\/yr|pa)?)/i,
  );
  if (lpaRange?.[1] && lpaRange[2]) {
    const a = Number(lpaRange[1]);
    const b = Number(lpaRange[2]);
    if (a > 0 && b >= a && b <= 200) {
      return {
        currency: 'INR',
        minAnnual: a * 100_000,
        maxAnnual: b * 100_000,
        raw: lpaRange[0].trim(),
      };
    }
  }
  const lpaSingle = text.match(
    /(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:lpa|lakhs?\s*(?:per\s+annum|\/yr|pa))/i,
  );
  if (lpaSingle?.[1]) {
    const v = Number(lpaSingle[1]);
    if (v > 0 && v <= 200) {
      return {
        currency: 'INR',
        minAnnual: v * 100_000,
        maxAnnual: v * 100_000,
        raw: lpaSingle[0].trim(),
      };
    }
  }

  // USD hourly: "$40-$60/hr" or "$50 per hour"
  const usdHourly = text.match(/\$\s*(\d{1,3})(?:\s*[-–to]+\s*\$?\s*(\d{1,3}))?\s*(?:\/hr|\/hour|per\s+hour)/i);
  if (usdHourly?.[1]) {
    const minH = Number(usdHourly[1]);
    const maxH = usdHourly[2] ? Number(usdHourly[2]) : minH;
    if (minH >= 5 && maxH <= 500) {
      return {
        currency: 'USD',
        minAnnual: minH * 2080,
        maxAnnual: maxH * 2080,
        raw: usdHourly[0].trim(),
      };
    }
  }

  // USD annual: "$100k - $140k", "$120,000"
  const usdK = text.match(/\$\s*(\d{2,3})\s*k(?:\s*[-–to]+\s*\$?\s*(\d{2,3})\s*k)?/i);
  if (usdK?.[1]) {
    const minK = Number(usdK[1]);
    const maxK = usdK[2] ? Number(usdK[2]) : minK;
    if (minK >= 10 && maxK <= 900) {
      return {
        currency: 'USD',
        minAnnual: minK * 1000,
        maxAnnual: maxK * 1000,
        raw: usdK[0].trim(),
      };
    }
  }

  const usdFull = text.match(/\$\s*(\d{2,3}),(\d{3})(?:\s*[-–to]+\s*\$?\s*(\d{2,3}),(\d{3}))?/);
  if (usdFull?.[1] && usdFull[2]) {
    const minVal = Number(`${usdFull[1]}${usdFull[2]}`);
    const maxVal = usdFull[3] && usdFull[4] ? Number(`${usdFull[3]}${usdFull[4]}`) : minVal;
    if (minVal >= 15_000 && maxVal <= 900_000) {
      return { currency: 'USD', minAnnual: minVal, maxAnnual: maxVal, raw: usdFull[0].trim() };
    }
  }

  return null;
}

export function checkSalaryGuardrail(params: {
  text: string;
  minExpectedInrLpa?: number;
  minExpectedUsdAnnual?: number;
}): { allowed: boolean; salary: ParsedSalaryEstimate | null; reason: string } {
  const salary = parseSalaryEstimate(params.text);
  if (!salary) return { allowed: true, salary: null, reason: '' };

  if (salary.currency === 'INR' && (params.minExpectedInrLpa ?? 0) > 0) {
    const minInr = (params.minExpectedInrLpa ?? 0) * 100_000;
    if (salary.maxAnnual < minInr) {
      return {
        allowed: false,
        salary,
        reason: `Below minimum INR salary (${salary.raw} < ${params.minExpectedInrLpa} LPA).`,
      };
    }
  }

  if (salary.currency === 'USD' && (params.minExpectedUsdAnnual ?? 0) > 0) {
    if (salary.maxAnnual < (params.minExpectedUsdAnnual ?? 0)) {
      return {
        allowed: false,
        salary,
        reason: `Below minimum USD salary (${salary.raw} < $${params.minExpectedUsdAnnual}).`,
      };
    }
  }

  return { allowed: true, salary, reason: '' };
}
