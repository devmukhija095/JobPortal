/** Reads how many years of experience a job asks for. Years a company says about itself are ignored. */

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15,
};
const NUM = `\\d{1,2}(?:\\.\\d)?|${Object.keys(NUMBER_WORDS).join('|')}`;
const YEARS_RE = new RegExp(
  `(?<![\\d.\\w])(${NUM})\\s*(\\+|plus)?\\s*(?:(?:[-–—]|to)\\s*(${NUM})\\s*(?:\\+|plus)?)?\\s*[- ]?(?:years?|yrs?)\\b`,
  'gi',
);

const FRESHER_RE =
  /\b(?:freshers?\s+(?:are\s+|is\s+)?(?:welcome|can\s+(?:also\s+)?apply|may\s+apply|eligible|considered|only|preferred)|(?:open\s+to|for|hiring|both)\s+freshers?|no\s+(?:prior\s+|previous\s+|work\s+)*experience\s+(?:is\s+)?(?:required|needed|necessary)|recent\s+graduates?\s+(?:are\s+)?welcome)\b/i;
const NOT_FRESHER_RE = /\b(?:not|no)\s+(?:open\s+|suitable\s+)?(?:for\s+|to\s+)?freshers?\b/i;

/** The words before the number are about the company, not the person. */
const COMPANY_BEFORE_RE =
  /\b(?:we|we've|we’ve|our|company|firm|agency|organi[sz]ation|group|founders?|brand|clients?|founded|established|celebrating|business)\b[^.!?\n]*$/i;
/** ...unless the sentence says what they are asking for. */
const ASKS_BEFORE_RE =
  /\b(?:need|needs|want|require[sd]?|requires|requirement|requirements|looking\s+for|seek|seeking|expect|prefer|you|your|candidates?|applicants?|someone|must|should|minimum|min|at\s+least)\b[^.!?\n]*$/i;
const COMPANY_AFTER_RE =
  /^\W*(?:in\s+(?:the\s+)?(?:business|operation|market|existence)|ago|old|young|of\s+(?:history|excellence|innovation|growth|trust|operation|service|legacy|combined|collective)|combined|collective|or\s+older|of\s+age|serving|strong)\b/i;
/** Lengths of time that have nothing to do with experience. */
const OTHER_AFTER_RE =
  /^\W*(?:service\s+|full[- ]?time\s+|fixed[- ]?term\s+|bachelor|college\s+|university\s+)*(?:bond|agreement|contract|commitment|warranty|degree|diploma|course|program(?:me)?|plan|roadmap|internship|passport|visa)\b/i;
const OPTIONAL_AFTER_RE =
  /^[^.!?;\n]{0,50}\b(?:is\s+a\s+(?:big\s+|strong\s+|huge\s+)?(?:plus|bonus)|(?:a\s+)?(?:plus|bonus)\s*(?:[.!;)]|$)|nice\s+to\s+have|preferred|desirable|not\s+(?:required|mandatory))/i;
const UPPER_LIMIT_BEFORE_RE = /\b(?:up\s*to|upto|less\s+than|under|below|within|maximum|max\.?|no\s+more\s+than)\s*$/i;
const ASKED_BEFORE_RE = /\b(?:exp(?:erience)?|minimum|min\.?|at\s+least|requires?|required|with|have|having|need|must|of)\b[^.!?\n]{0,40}$/i;
const ASKED_AFTER_RE =
  /^\W*(?:of\s+|in\s+|with\s+|as\s+|relevant\s+|professional\s+|hands[- ]?on\s+|industry\s+|total\s+|work(?:ing)?\s+|exp|experience|building|developing|designing|writing|using|required|needed|or\s+more)/i;

const toNumber = (raw: string) => NUMBER_WORDS[raw.toLowerCase()] ?? Number(raw);

/** The least years asked for; 0 when beginners are welcome; null when the job does not say. */
export function extractMinRequiredYears(raw: string): number | null {
  const text = (raw || '').replace(/[ \t\r]+/g, ' ');
  if (FRESHER_RE.test(text) && !NOT_FRESHER_RE.test(text)) return 0;

  let found: number | null = null;
  for (const m of text.matchAll(YEARS_RE)) {
    const low = toNumber(m[1]!);
    const high = m[3] ? toNumber(m[3]) : null;
    if (!Number.isFinite(low) || low > 25 || (high !== null && high < low)) continue;
    const before = text.slice(Math.max(0, m.index - 90), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 90);

    if (COMPANY_AFTER_RE.test(after) || OTHER_AFTER_RE.test(after) || OPTIONAL_AFTER_RE.test(after)) continue;
    const company = before.match(COMPANY_BEFORE_RE);
    if (company && !ASKS_BEFORE_RE.test(before)) continue;

    if (UPPER_LIMIT_BEFORE_RE.test(before) || (high !== null && low === 0)) return 0;
    const isAsked = high !== null || Boolean(m[2]) || ASKED_BEFORE_RE.test(before) || ASKED_AFTER_RE.test(after);
    if (!isAsked) continue;
    if (found === null || low > found) found = low;
  }
  return found;
}
