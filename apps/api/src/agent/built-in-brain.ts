import { classifyAgentIntent } from '../services/browser-agent.service.js';

/**
 * What the built-in agent understands besides its older commands (search, apply, click, open an address).
 * It works with fixed rules and no AI key. What it does not understand is said openly, never answered with silence.
 */
export type BuiltInTask =
  | { kind: 'profile_fill'; updateAll: boolean; loose: boolean }
  | { kind: 'set_value'; target: string; value: string; append: boolean; save: boolean; onSite: boolean }
  | { kind: 'save' }
  | { kind: 'open_place'; place: string }
  | { kind: 'ask_page'; question: string };

const POLITE_RE = /^(?:(?:please|pls|kindly|now|ok(?:ay)?|hey|hi|can\s+you|could\s+you|would\s+you|will\s+you|i\s+want\s+(?:you\s+)?to|i\s+need\s+(?:you\s+)?to)[\s,]+)+/i;
const ON_SITE_RE =
  /\s+(?:(?:on|in|at)\s+(?:this|the|my)\s+(?:site|page|website|portal|platform|account|profile)|here|on\s+(?:naukri|linkedin|indeed|instahyre|internshala|foundit|hirist|iimjobs|wellfound|cutshort|weekday|glassdoor)(?:\s+profile)?)(?=[\s,.!]|$)/i;
const AND_SAVE_RE = /\s*(?:,|\band\b)?\s*(?:then\s+)?\bsave(?:\s+(?:it|this|them|that|(?:the\s+)?changes?|(?:my\s+)?profile))?\s*[.!]*$/i;

const QUESTION_START_RE = /^(?:what|which|where|why|when|who|how|is|are|am|does|do|did|has|have|was|were|should|can\s+i)\b/i;

function unquote(s: string): string {
  return s
    .trim()
    .replace(/^["“'‘]+|["”'’]+$/g, '')
    .replace(/[.!]+$/, '')
    .trim();
}

export function understandTask(rawMessage: string): BuiltInTask | null {
  const message = rawMessage.trim().replace(POLITE_RE, '').trim();
  if (!message || message.length > 1500) return null;
  const lower = message.toLowerCase();

  if (/^(?:(?:click|press|hit)\s+(?:on\s+)?)?save(?:\s+(?:it|this|them|that|now|(?:the\s+|my\s+)?(?:changes?|profile|details)))?[.!]*$/i.test(message)) {
    return { kind: 'save' };
  }

  const onSite = ON_SITE_RE.test(message);
  const wantsSave = AND_SAVE_RE.test(message) && !/^save\b/i.test(message);
  const core = message.replace(AND_SAVE_RE, '').replace(ON_SITE_RE, ' ').trim();

  const set = core.match(
    /^(?:update|change|set|edit|replace|make|write)\s+(?:my|the)\s+(.{2,45}?)\s*(?:\s(?:to|as|with|into)\s|\s*[=:]\s*)\s*([\s\S]+)$/i,
  );
  if (set && !/^(?:whole\s+|full\s+)?(?:profile|form|details|account)$/i.test(set[1]!.trim())) {
    return {
      kind: 'set_value',
      target: set[1]!.replace(/^profile\s+(?!summary)/i, '').trim(),
      value: unquote(set[2]!),
      append: false,
      save: wantsSave,
      onSite,
    };
  }
  const add =
    core.match(/^add\s+(.{1,300}?)\s+(?:to|in|into)\s+(?:my|the)\s+(.{2,40})$/i) ??
    core.match(/^add\s+(.{1,300}?)\s+(?:to|in|into)\s+((?:key\s+)?skills|languages|preferred\s+locations)$/i);
  if (add && !/\b(?:queue|jobs?|list|cart)\b/i.test(add[2]!)) {
    return { kind: 'set_value', target: unquote(add[2]!), value: unquote(add[1]!), append: true, save: wantsSave, onSite };
  }
  const type = core.match(/^(?:type|write|enter|put|input)\s+([\s\S]{1,900}?)\s+(?:in|into|in\s+to|as|for)\s+(?:the\s+|my\s+)?(.{2,50}?)(?:\s+(?:box|field|input))?$/i);
  if (type) {
    return { kind: 'set_value', target: unquote(type[2]!), value: unquote(type[1]!), append: false, save: wantsSave, onSite: true };
  }

  const isAboutForm = /\b(?:form|application|apply|jobs?)\b/i.test(lower);
  const fillsProfile =
    /\bprofile\s+(?:bhar|complete|update|pura)\s*(?:do|dena|karo|kar\s*do|kar\s*dena)\b/i.test(lower) ||
    /\b(?:complete|fill(?:\s*(?:in|up|out))?|autofill|auto-fill|update|finish|build|create|set\s*up|improve|edit)\b[^.?]{0,30}\bprofile\b/i.test(lower) &&
    !/\bprofile\s+(?:summary|headline|photo|picture|url|link)\b/i.test(lower);
  const fillsDetails = /\b(?:fill|enter|put|add|update)\b[^.?]{0,24}\bmy\s+(?:details|information|info|data)\b/i.test(lower);
  if ((fillsProfile || fillsDetails) && !isAboutForm && !QUESTION_START_RE.test(message)) {
    return {
      kind: 'profile_fill',
      updateAll: /\b(?:update\s+all|replace|overwrite|everything|every\s+field)\b/i.test(lower),
      loose: !fillsProfile,
    };
  }

  const place = lower.match(
    /^(?:open|show|go\s+to|view|see|take\s+me\s+to)\s+(?:me\s+)?(?:my|the)\s+((?:saved|applied|recommended)\s+jobs|profile(?:\s+page)?|applications?(?:\s+(?:page|list))?|messages|inbox|notifications?|resume)[.!]*$/,
  );
  if (place) return { kind: 'open_place', place: place[1]!.replace(/\s+(?:page|list)$/, '') };

  if (/^who\s+are\s+you\b/i.test(message)) return null;
  // "How do I apply here?" asks for an answer. It is not an order to apply.
  if (/^(?:how|why|where|when|should|can)\s+(?:do|does|can|should|to|i)\b/i.test(message) && !/^how\s+do\s+you\b/i.test(message)) {
    return { kind: 'ask_page', question: message };
  }
  const asksForNumber = /^(?:how\s+(?:many|much|old|long)|who|when)\b/i.test(message);
  const isQuestion = asksForNumber || /^(?:what|which|where|why|how|is|are|am|does|do|did|has|have|was|were|tell\s+me)\b/i.test(message) || /\?\s*$/.test(message);
  if (isQuestion && !/^what(?:\s+can|\s+do)\s+you\b|^what'?s?\s+(?:is\s+)?on\b|^(?:help|how\s+do\s+you)\b/i.test(message)) {
    const older = classifyAgentIntent(message).kind;
    if (asksForNumber || older === 'help_or_chat' || older === 'inspect' || older === 'set_requirements') {
      return { kind: 'ask_page', question: message };
    }
  }
  return null;
}

/** "Complete my profile, then find 3 jobs and apply" becomes two steps. Only parts that are commands are split off. */
export function splitSteps(message: string): string[] {
  const isCommand = (part: string) => {
    if (understandTask(part)) return true;
    const kind = classifyAgentIntent(part).kind;
    return kind !== 'help_or_chat' && kind !== 'set_requirements';
  };
  const byThen = message
    .split(/\s*(?:[,;.]\s*(?:and\s+)?(?:then|after\s+that)|\s(?:and\s+)?then|\band\s+after\s+that|;)\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const parts = byThen.length > 1 && byThen.every(isCommand) ? byThen : [message.trim()];
  return parts.flatMap((part) => {
    const and = part.match(/^([\s\S]+?\bprofile\b[\s\S]*?)\s*(?:,|\s)\s*(?:and|&)\s+((?:find|search|apply|look|show|open)\b[\s\S]+)$/i);
    return and && understandTask(and[1]!)?.kind === 'profile_fill' && isCommand(and[2]!) ? [and[1]!, and[2]!] : [part];
  });
}

const STOP_WORDS = new Set(
  'a an the is are am was were be been do does did has have had i me my mine you your it its this that these those of on in at to for from with and or by as what which who whom whose where when why how many much long old tell there any can could will would should page site here about please number'.split(' '),
);

function stem(word: string): string {
  return word.length > 4 ? word.replace(/(?:ations?|ions?|ing|ed|es|s|e)$/, '') : word;
}

function meaningfulWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/%/g, ' percent ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map(stem);
}

/** Finds the lines of the page that answer the question. Returns the words of the page, never an invented answer. */
export function answerFromPage(question: string, pageText: string): string[] {
  const wanted = [...new Set(meaningfulWords(question))];
  if (wanted.length === 0) return [];
  const asksForNumber = /\b(?:how\s+(?:many|much|old|long)|when|percent|number|salary|ctc|date)\b|%/i.test(question);
  const lines = pageText.split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length >= 2);
  const scored: Array<{ text: string; score: number; at: number }> = [];
  lines.forEach((line, at) => {
    for (const sentence of line.length > 260 ? line.split(/(?<=[.!?])\s+/) : [line]) {
      const has = new Set(meaningfulWords(sentence));
      const hits = wanted.filter((w) => has.has(w)).length;
      if (hits === 0 || hits / wanted.length < 0.5) continue;
      // "Notice period" on one line and "30 days" on the next belong together.
      const next = lines[at + 1] ?? '';
      const isLabel = sentence.length <= 40 && !/\d/.test(sentence) && next.length <= 80;
      const text = isLabel && next ? `${sentence.replace(/[:\s]+$/, '')}: ${next}` : sentence;
      scored.push({ text: text.slice(0, 260), at, score: hits / wanted.length + (asksForNumber && /\d/.test(text) ? 0.5 : 0) - sentence.length / 2000 });
    }
  });
  scored.sort((a, b) => b.score - a.score || a.at - b.at);
  const best = scored[0]?.score ?? 0;
  return [...new Set(scored.filter((s) => s.score >= best - 0.2).map((s) => s.text))].slice(0, 3);
}

const SAVE_TEXT_RE =
  /^(?:save|update|done)(?:\s+(?:&|and)\s+(?:close|exit|finish|next|continue))?(?:\s+(?:my\s+|the\s+)?(?:changes?|profile|details?|info(?:rmation)?|resume|skills?|headline|summary|section))?$/i;
const APPLICATION_WORD_RE = /\b(?:apply|submit|send|application)\b/i;

export interface PageIdentity {
  url: string;
  /** Title and main heading. */
  heading: string;
}

export function isProfilePage(page: PageIdentity): boolean {
  let path = '';
  try {
    const u = new URL(page.url);
    path = `${u.hostname.startsWith('profile.') ? '/profile' : ''}${u.pathname}`.toLowerCase();
  } catch {
    return false;
  }
  if (/\/(?:apply|applications?|jobs?|careers?|openings?|postings?)(?:\/|$|-)/.test(path)) return false;
  return /profile|mnjuser|^\/in\/|resume|\/account|preferences|onboarding/.test(path) || /\bprofile\b/i.test(page.heading);
}

/** A button that only says "Save", "Update" or the like. */
export function saysSave(control: { tag: string; type: string; role: string; text: string; label: string }): boolean {
  if (!['button', 'a'].includes(control.tag) && !['submit', 'button'].includes(control.type) && control.role !== 'button') return false;
  if (APPLICATION_WORD_RE.test(`${control.text} ${control.label}`)) return false;
  return SAVE_TEXT_RE.test((control.text || control.label || '').replace(/\s+/g, ' ').trim());
}

/** "Save" on the profile page of a job site changes the profile only. It is not the button that sends an application. */
export function isProfileSave(
  control: { tag: string; type: string; role: string; text: string; label: string },
  page: PageIdentity,
): boolean {
  return saysSave(control) && isProfilePage(page);
}
