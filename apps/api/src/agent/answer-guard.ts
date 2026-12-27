import { isHoneypotControl } from '../services/ats-playbooks.js';

/** Fields the agent never types into, whatever it is asked. */
export const SECRET_FIELD_RE =
  /(password|passcode|otp|one.?time|verification\s*code|captcha|cvv|card\s*pin|security\s*code|g-recaptcha|h-captcha|cf-turnstile)/i;

/** Questions about the person that have one true answer. A guess here is a false statement to an employer. */
const FACT_RE =
  /(gender|\bsex\b|\brace\b|ethnic|disab|veteran|criminal|convict|felony|offen[cs]e|sponsor|visa|authori[sz]|eligible|citizen|national|religio|marital|caste|pregnan|birth|\bdob\b|\bage\b|salary|\bctc\b|compensation|\bpay\b|notice|experience|\bgpa\b|cgpa|percentage|grade|phone|mobile|e-?mail|passport|aadhaa?r|\bpan\b|\bssn\b|licen[cs]e|clearance|address|postal|\bzip\b|pin\s*code|relocat|start\s*date|availab|joining|referr|relative|previously\s+(?:worked|applied|employed)|degree|university|college|graduat|certificat)/i;

const DEMOGRAPHIC_RE = /(gender|\bsex\b|\brace\b|ethnic|disab|veteran|religio|marital|caste|orientation)/i;
const DECLINE_RE = /(prefer\s+not|rather\s+not|decline|do(?:n'?t| not)\s+(?:wish|want)|not\s+to\s+(?:say|answer|disclose))/i;
const CONSENT_RE =
  /(agree|consent|certif|acknowledg|declar|confirm|terms|privacy|newsletter|subscrib|marketing|promotional|job\s*alert|authori[sz]e)/i;
const YES_NO_RE = /^(?:yes|no|true|false|y|n)\b/i;

export interface AnswerControl {
  tag: string;
  type: string;
  role: string;
  label: string;
  name: string;
  id: string;
  placeholder: string;
  text: string;
  groupLabel?: string;
  inSearchOrNavChrome?: boolean;
}

export interface AnswerFacts {
  /** Everything known about the user: profile, trained answers, preferences and what they wrote. */
  known: string;
  /** Only what the user wrote as an answer to a question from the agent. */
  replies: string;
  /** The answer the profile and trained answers give for this exact field, when there is one. */
  suggested: string | null;
  /** The trained answers say this box may be ticked. */
  tickAllowed: boolean;
}

function plain(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function hasWords(text: string, words: string): boolean {
  return ` ${plain(text)} `.includes(` ${words} `);
}

export function isChoice(control: Pick<AnswerControl, 'type' | 'role'>): boolean {
  return ['radio', 'checkbox'].includes(control.type) || ['radio', 'checkbox', 'switch'].includes(control.role);
}

/**
 * Checks one answer before it reaches the page. Returns why it is refused, or null when it may be used.
 * This is code and not a sentence in the prompt, so a page or a mistake of the model cannot talk its way around it.
 */
export function refuseAnswer(control: AnswerControl, value: string, facts: AnswerFacts): string | null {
  if (control.inSearchOrNavChrome) return null;
  const question = [control.groupLabel, control.label, control.placeholder, control.name, control.id]
    .filter(Boolean)
    .join(' ');
  if (SECRET_FIELD_RE.test(question) || control.type === 'password') {
    return 'This is a password or code field. Only the user may fill it: use ask_user.';
  }
  if (isHoneypotControl(control)) {
    return 'This is a trap field for robots. Leave it empty.';
  }

  const isTickBox = control.type === 'checkbox' || control.role === 'checkbox';
  if (isTickBox && CONSENT_RE.test(`${question} ${control.text}`)) {
    if (facts.tickAllowed || /\b(?:yes|agree|ok|okay|accept|tick|check)\b/i.test(facts.replies)) return null;
    return 'This box gives consent in the name of the user. Ask them first with ask_user.';
  }

  const isOpenText = control.tag === 'textarea' && value.length > 60;
  const mustBeKnown = isOpenText ? DEMOGRAPHIC_RE.test(question) : FACT_RE.test(question);
  if (!mustBeKnown) return null;

  if (DEMOGRAPHIC_RE.test(question) && DECLINE_RE.test(value)) return null;

  const wanted = plain(value);
  if (!wanted) return null;
  if (facts.suggested) {
    const suggested = plain(facts.suggested);
    if (suggested === wanted || (suggested && (hasWords(value, suggested) || hasWords(facts.suggested, wanted)))) {
      return null;
    }
  }
  const digits = value.replace(/\D/g, '');
  if (digits.length >= 7 && facts.known.replace(/[^\d\n]/g, '').includes(digits.slice(-10))) return null;
  if (hasWords(facts.replies, wanted)) return null;
  // Short answers such as "yes", "no" or "5" appear in any text by chance, so they do not count as known.
  if (!YES_NO_RE.test(wanted) && wanted.length >= 3 && hasWords(facts.known, wanted)) return null;

  return `Nothing the user gave says "${value.slice(0, 60)}" for this question. Do not guess: use ask_user, or leave it empty if it is optional.`;
}
