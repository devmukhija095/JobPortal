import type { Page } from 'playwright';
import { cleanQuestionLabel, classifyQuestion } from './question-match.js';
import { isProfilePage, isProfileSave, type PageIdentity } from './built-in-brain.js';
import type { AgentDomControl } from '../services/browser-agent.service.js';

/**
 * Fills the profile of the user on a job site, step by step and without an AI key:
 * find the profile, read what is there, show the user what would change, and save only after their yes.
 */
export interface SiteProfileHost {
  page(): Page;
  controls(): Promise<AgentDomControl[]>;
  isInput(control: AgentDomControl): boolean;
  isResumeUpload(control: AgentDomControl, all: AgentDomControl[]): boolean;
  text(): Promise<string>;
  identity(): Promise<PageIdentity>;
  click(control: AgentDomControl, label: string): Promise<void>;
  /** Clicks an element that was marked with data-ap-open. */
  clickMark(mark: string, label: string): Promise<boolean>;
  value(control: AgentDomControl): Promise<string>;
  /** Text right around the box, where chosen skills are shown. */
  near(control: AgentDomControl): Promise<string>;
  type(control: AgentDomControl, value: string): Promise<boolean>;
  addSkills(control: AgentDomControl, skills: string[]): Promise<string[]>;
  upload(control: AgentDomControl): Promise<boolean>;
  navigate(url: string): Promise<void>;
  settle(): Promise<void>;
  /** Pauses for a sign-in or a human check. */
  gate(): Promise<boolean>;
  errors(): Promise<string[]>;
  suggest(control: AgentDomControl): { value: string; fieldLabel: string } | null;
  refuse(control: AgentDomControl, value: string, suggested: string | null, said: string): string | null;
  progress(detail: string): void;
  stopped(): boolean;
  skills: string[];
  resumeFilename: string;
  profileUrls: string[];
}

export interface ProfileChange {
  label: string;
  from: string;
  to: string;
  /** Which part of the page it belongs to; empty for a page with one form. */
  section: string;
  /** Only the skills that are missing on the site. */
  addSkills?: string[];
  isResume?: boolean;
}

export interface ProfilePlan {
  mode: 'form' | 'sections';
  url: string;
  /** Empty on the site. */
  changes: ProfileChange[];
  /** The site has another value. Changed only when the user asks for it. */
  different: ProfileChange[];
  /** Required on the site, but not in the ApplyPilot profile. */
  needs: string[];
}

export type ReachResult = { kind: 'form' | 'sections'; url: string } | { kind: 'gated' } | { kind: 'stopped' } | { kind: 'not_found' };

const EDIT_PROFILE_RE =
  /^(?:(?:complete|edit|update|finish|build|view\s*(?:&|and)\s*update|manage)\s+(?:your\s+|my\s+)?(?:\w+\s+)?profile|edit\s+details)\b/i;
const OPEN_PROFILE_RE = /^(?:(?:view|my|your|go\s+to|see)\s+(?:my\s+|your\s+|full\s+)?profile|profile|me)$/i;
/** Changing these can lock the user out or needs a code, so they are never replaced. */
const SIGN_IN_FIELD_RE = /^(?:Email|Phone Number)$/;
const MAX_SECTIONS = 14;

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
const labelOf = (c: AgentDomControl) => cleanQuestionLabel(c.groupLabel || c.label || c.placeholder || c.name || c.id).slice(0, 60);
const signature = (c: AgentDomControl) => [c.frameUrl ?? '', c.tag, c.type, c.name, c.id, c.label, c.placeholder].join('|');
const isClickable = (c: AgentDomControl) =>
  c.tag === 'a' || c.tag === 'button' || c.type === 'submit' || c.type === 'button' || c.role === 'button' || c.role === 'link';
const wordsOf = (c: AgentDomControl) => (c.text || c.label || '').replace(/\s+/g, ' ').trim();

function sameOnSite(current: string, wanted: string): boolean {
  const a = plain(current);
  const b = plain(wanted);
  if (!a || !b) return false;
  if (a === b) return true;
  const digits = (s: string) => s.replace(/\D/g, '');
  if (/^[\d\s+()-]+$/.test(wanted) && digits(wanted).length >= 10) return digits(a).slice(-10) === digits(b).slice(-10);
  return Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a));
}

async function newInputs(host: SiteProfileHost, before: string[], leftPage: boolean): Promise<AgentDomControl[]> {
  const all = await host.controls();
  if (leftPage) return all;
  const left = [...before];
  return all.filter((c) => {
    const at = left.indexOf(signature(c));
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
}

function findSave(controls: AgentDomControl[], identity: PageIdentity): AgentDomControl | undefined {
  // The profile may open in a window on top of a page with another name, so the page counts as a profile here.
  const here: PageIdentity = { url: identity.url, heading: `${identity.heading} profile` };
  return controls.filter((c) => isProfileSave(c, here)).at(-1);
}

/** Compares every box with the ApplyPilot profile. Changes nothing. */
async function compare(host: SiteProfileHost, controls: AgentDomControl[], section: string) {
  const changes: ProfileChange[] = [];
  const different: ProfileChange[] = [];
  const needs: string[] = [];
  const pageText = await host.text();
  for (const c of controls) {
    if (c.tag === 'input' && c.type === 'file') {
      if (host.resumeFilename && host.isResumeUpload(c, controls) && !pageText.includes(host.resumeFilename)) {
        changes.push({ label: 'Resume', from: '', to: host.resumeFilename, section, isResume: true });
      }
      continue;
    }
    if (!host.isInput(c)) continue;
    const label = labelOf(c);
    const current = (await host.value(c)).trim();
    const suggested = host.suggest(c);
    if (!suggested || host.refuse(c, suggested.value, suggested.value, '')) {
      if (c.required && !current) needs.push(label);
      continue;
    }
    if (suggested.fieldLabel === 'Skills') {
      const there = ` ${plain(`${current} ${await host.near(c)}`)} `;
      const missing = host.skills.filter((s) => !there.includes(` ${plain(s)} `));
      if (missing.length === 0) continue;
      const known = host.skills.length - missing.length;
      const change = {
        label,
        from: current || (known > 0 ? `${known} of your skills` : ''),
        to: current ? `${current.replace(/[,\s]+$/, '')}, ${missing.join(', ')}` : missing.join(', '),
        section,
        addSkills: missing,
      };
      changes.push(change);
      continue;
    }
    if (!current) changes.push({ label, from: '', to: suggested.value, section });
    else if (!sameOnSite(current, suggested.value) && !SIGN_IN_FIELD_RE.test(suggested.fieldLabel)) {
      different.push({ label, from: current, to: suggested.value, section });
    }
  }
  return { changes, different, needs };
}

export async function reachSiteProfile(host: SiteProfileHost): Promise<ReachResult> {
  const visited = new Set<string>();
  const addresses = [...host.profileUrls];
  for (let hop = 0; hop < 6; hop++) {
    if (host.stopped()) return { kind: 'stopped' };
    if (await host.gate()) return { kind: 'gated' };
    const [controls, identity] = [await host.controls(), await host.identity()];
    const known = controls.filter((c) => host.isInput(c) && host.suggest(c)).length;
    const save = findSave(controls, identity);
    const sends = controls.some((c) => isClickable(c) && /\b(?:apply|submit\s+application|send\s+application)\b/i.test(wordsOf(c)) && !c.inSearchOrNavChrome);
    if (known > 0 && save && (isProfilePage(identity) || (known >= 3 && !sends))) return { kind: 'form', url: identity.url };

    const link = [EDIT_PROFILE_RE, ...(isProfilePage(identity) ? [] : [OPEN_PROFILE_RE])]
      .map((re) => controls.find((c) => isClickable(c) && re.test(wordsOf(c)) && !visited.has(wordsOf(c).toLowerCase())))
      .find(Boolean);
    if (link) {
      visited.add(wordsOf(link).toLowerCase());
      host.progress(`Opening "${wordsOf(link).slice(0, 40)}"`);
      await host.click(link, `Opening ${wordsOf(link).slice(0, 40)}`);
      await host.settle();
      continue;
    }
    if (isProfilePage(identity) && (await markOpeners(host.page())).length > 0) return { kind: 'sections', url: identity.url };
    const address = addresses.shift();
    if (!address) return { kind: 'not_found' };
    host.progress('Opening your profile page');
    await host.navigate(address);
    await host.settle();
  }
  return { kind: 'not_found' };
}

interface Opener {
  mark: string;
  key: string;
  name: string;
  isAdd: boolean;
}

/** Marks the "Edit" and "Add" buttons and pencil icons of the page, with the heading they belong to. */
async function markOpeners(page: Page): Promise<Opener[]> {
  const found = await page
    .evaluate(() => {
      const out: Array<{ mark: string; text: string; heading: string }> = [];
      document.querySelectorAll('[data-ap-open]').forEach((el) => el.removeAttribute('data-ap-open'));
      const nodes = document.querySelectorAll<HTMLElement>(
        'button, a, [role="button"], span[class*="edit" i], i[class*="edit" i], em[class*="edit" i], [aria-label*="edit" i], [data-testid*="edit" i], span[class*="add" i]',
      );
      for (const el of Array.from(nodes)) {
        if (el.closest('header, nav, footer, aside form, [data-ap-open]')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || getComputedStyle(el).visibility === 'hidden') continue;
        const own = (el.textContent || '').replace(/\s+/g, ' ').trim();
        const name = [own, el.getAttribute('aria-label') || '', el.getAttribute('title') || '']
          .map((t) => t.trim())
          .sort((a, b) => Number(/^(?:edit|add|update)\b/i.test(b)) - Number(/^(?:edit|add|update)\b/i.test(a)))[0]!;
        const icon = `${typeof el.className === 'string' ? el.className : ''} ${el.getAttribute('data-testid') || ''}`;
        const isWord = own.length <= 40 && /^(?:edit|add|update)\b/i.test(name);
        const isPencil = own.length <= 20 && /(?:^|[\s_-])(?:edit|pencil)(?:$|[\s_-])/i.test(icon);
        if (!isWord && !isPencil) continue;
        let heading = '';
        for (let box = el.parentElement, up = 0; box && up < 6 && !heading; box = box.parentElement, up++) {
          const title = box.querySelector('h1, h2, h3, h4, h5, [class*="title" i], [class*="heading" i], legend');
          heading = (title?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        }
        const mark = String(out.length);
        el.setAttribute('data-ap-open', mark);
        out.push({ mark, text: name.slice(0, 60), heading });
      }
      return out;
    })
    .catch(() => []);
  const seen = new Map<string, number>();
  return found
    .filter((o) => !/\b(?:delete|remove|photo|picture|avatar|banner|cover|video|password|e-?mail|phone|privacy|visibility|settings|alert|url|cart)\b/i.test(`${o.text} ${o.heading}`))
    .map((o) => {
      const base = `${o.heading}|${o.text}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const isAdd = /^add\b/i.test(o.text);
      const words = o.text.replace(/^(?:edit|add|update)\b/i, '').replace(/one\s*theme/i, '').trim();
      return { mark: o.mark, key: `${base}|${n}`, name: words || o.heading || o.text, isAdd };
    });
}

async function openSection(host: SiteProfileHost, key: string) {
  const opener = (await markOpeners(host.page())).find((o) => o.key === key);
  if (!opener) return null;
  const before = (await host.controls()).map(signature);
  const urlBefore = host.page().url();
  if (!(await host.clickMark(opener.mark, `Opening ${opener.name}`))) return null;
  for (let i = 0; i < 6; i++) {
    await host.page().waitForTimeout(350).catch(() => undefined);
    const leftPage = host.page().url().split('#')[0] !== urlBefore.split('#')[0];
    const controls = await newInputs(host, before, leftPage);
    if (controls.some((c) => host.isInput(c) || c.type === 'file')) return { opener, controls, before, urlBefore };
  }
  return { opener, controls: [], before, urlBefore };
}

async function closeSection(host: SiteProfileHost, opened: { controls: AgentDomControl[]; before: string[]; urlBefore: string }) {
  const page = host.page();
  if (page.url().split('#')[0] !== opened.urlBefore.split('#')[0]) {
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 10_000 }).catch(() => undefined);
    if (page.url() !== opened.urlBefore) await host.navigate(opened.urlBefore);
    await host.settle();
    return;
  }
  const close = opened.controls.find((c) => isClickable(c) && /^(?:cancel|close|dismiss|discard|back|x|×|✕)$/i.test(wordsOf(c)));
  if (close) await host.click(close, 'Closing');
  else await page.keyboard.press('Escape').catch(() => undefined);
  await page.waitForTimeout(350).catch(() => undefined);
}

export async function planSiteProfile(host: SiteProfileHost, reached: { kind: 'form' | 'sections'; url: string }): Promise<ProfilePlan> {
  const plan: ProfilePlan = { mode: reached.kind, url: reached.url, changes: [], different: [], needs: [] };
  if (reached.kind === 'form') {
    host.progress('Reading what is already in your profile');
    Object.assign(plan, await compare(host, await host.controls(), ''));
    return plan;
  }
  const openers = (await markOpeners(host.page())).slice(0, MAX_SECTIONS);
  for (const { key } of openers) {
    if (host.stopped()) break;
    const opened = await openSection(host, key);
    if (!opened) continue;
    host.progress(`Reading "${opened.opener.name.slice(0, 40)}"`);
    if (opened.controls.length > 0) {
      const found = await compare(host, opened.controls, key);
      const pageText = plain(await host.text());
      // "Add education" is not needed when that education is already in the list.
      const isThere = opened.opener.isAdd && found.changes.length > 0 && found.changes.every((c) => pageText.includes(plain(c.to)));
      if (!isThere) {
        const canSave = findSave(opened.controls, await host.identity());
        if (found.needs.length > 0 || !canSave) {
          if (found.changes.length > 0) plan.needs.push(...found.needs.map((n) => `${opened.opener.name}: ${n}`));
        } else {
          plan.changes.push(...found.changes);
          plan.different.push(...found.different);
        }
      }
    }
    await closeSection(host, opened);
  }
  return plan;
}

async function typeChanges(host: SiteProfileHost, wanted: ProfileChange[], controls: AgentDomControl[]): Promise<{ typed: string[]; failed: string[] }> {
  const typed: string[] = [];
  const failed: string[] = [];
  for (const change of wanted) {
    if (host.stopped()) break;
    const control = controls.find((c) =>
      change.isResume ? c.type === 'file' && host.isResumeUpload(c, controls) : host.isInput(c) && labelOf(c) === change.label,
    );
    if (!control) {
      failed.push(change.label);
      continue;
    }
    host.progress(`Filling ${change.label}`);
    let ok: boolean;
    if (change.isResume) ok = await host.upload(control);
    else if (change.addSkills && (control.role === 'combobox' || control.customCombobox)) {
      ok = (await host.addSkills(control, change.addSkills)).length > 0;
    } else ok = await host.type(control, change.to);
    (ok ? typed : failed).push(change.label);
  }
  return { typed, failed };
}

/** Presses Save and looks whether the site took it. */
export async function pressSave(
  host: SiteProfileHost,
  controls: AgentDomControl[],
): Promise<{ result: 'saved' | 'unclear' | 'refused' | 'no_button'; detail: string }> {
  const save = findSave(controls, await host.identity());
  if (!save) return { result: 'no_button', detail: '' };
  const urlBefore = host.page().url();
  const textBefore = await host.text();
  await host.click(save, `Pressing "${wordsOf(save)}"`);
  for (let i = 0; i < 8; i++) {
    await host.page().waitForTimeout(500).catch(() => undefined);
    const text = await host.text();
    const isNew = (re: RegExp) => (text.match(re)?.length ?? 0) > (textBefore.match(re)?.length ?? 0);
    if (isNew(/\b(?:saved|updated|successful(?:ly)?)\b/gi)) return { result: 'saved', detail: '' };
    const errors = (await host.errors()).filter((e) => !/\b(?:saved|updated|success)/i.test(e) && !textBefore.includes(e));
    if (errors.length > 0) return { result: 'refused', detail: errors.slice(0, 2).join(' ') };
    if (host.page().url() !== urlBefore) {
      await host.settle();
      return { result: 'saved', detail: '' };
    }
    const stillOpen = (await host.controls()).some((c) => signature(c) === signature(save));
    if (!stillOpen) return { result: 'saved', detail: '' };
  }
  return { result: 'unclear', detail: '' };
}

/** Fills and saves after the yes of the user. Returns one line for every part. */
export async function applySiteProfile(host: SiteProfileHost, plan: ProfilePlan, updateAll: boolean): Promise<string[]> {
  const wanted = [...plan.changes, ...(updateAll ? plan.different : [])];
  const report: string[] = [];
  const tell = (names: string[], saved: Awaited<ReturnType<typeof pressSave>>) => {
    const what = names.join(', ');
    if (saved.result === 'saved') report.push(`Saved: ${what}.`);
    else if (saved.result === 'refused') report.push(`Not saved: ${what}. The site says: ${saved.detail}`);
    else if (saved.result === 'no_button') report.push(`Filled, but I found no Save button: ${what}. Please save it on the left.`);
    else report.push(`I pressed Save for ${what}, but the site did not confirm it. Please look on the left.`);
  };
  for (const section of [...new Set(wanted.map((c) => c.section))]) {
    if (host.stopped()) break;
    const mine = wanted.filter((c) => c.section === section);
    let controls: AgentDomControl[];
    let opened: Awaited<ReturnType<typeof openSection>> = null;
    if (section) {
      opened = await openSection(host, section);
      if (!opened || opened.controls.length === 0) {
        report.push(`I could not open this part again: ${mine.map((c) => c.label).join(', ')}.`);
        continue;
      }
      controls = opened.controls;
    } else {
      if (host.page().url() !== plan.url) {
        await host.navigate(plan.url);
        await host.settle();
      }
      controls = await host.controls();
    }
    const { typed, failed } = await typeChanges(host, mine, controls);
    if (failed.length > 0) report.push(`I could not fill: ${failed.join(', ')}.`);
    if (typed.length === 0 || host.stopped()) {
      if (opened) await closeSection(host, opened);
      continue;
    }
    const now = opened
      ? await newInputs(host, opened.before, host.page().url().split('#')[0] !== opened.urlBefore.split('#')[0])
      : await host.controls();
    const saved = await pressSave(host, now);
    tell(typed, saved);
    if (await host.gate()) break;
    if (opened && saved.result !== 'saved') await closeSection(host, opened);
  }
  return report;
}

/** Changes one box: "update my headline to React Developer". */
export async function setSiteValue(
  host: SiteProfileHost,
  task: { target: string; value: string; append: boolean; save: boolean },
  said: string,
): Promise<{ kind: 'gated' | 'stopped' } | { kind: 'said'; text: string }> {
  const asked = plain(task.target);
  const wantedField = classifyQuestion({ tag: 'input', type: 'text', label: task.target });
  const find = (controls: AgentDomControl[]) => {
    const boxes = controls.filter((c) => host.isInput(c));
    const byName = boxes.filter((c) => plain(labelOf(c)) === asked);
    const byWord = boxes.filter((c) => ` ${plain(labelOf(c))} `.includes(` ${asked} `));
    const byField = boxes.filter((c) => {
      const q = classifyQuestion(c);
      return wantedField.kind === 'field' && q.kind === 'field' && q.field === wantedField.field;
    });
    return byName[0] ?? byWord[0] ?? byField[0];
  };

  let controls = await host.controls();
  let control = find(controls);
  if (!control) {
    const reached = await reachSiteProfile(host);
    if (reached.kind === 'gated' || reached.kind === 'stopped') return { kind: reached.kind };
    if (reached.kind === 'form') {
      controls = await host.controls();
      control = find(controls);
    } else if (reached.kind === 'sections') {
      const openers = await markOpeners(host.page());
      const isNamed = (o: Opener) => ` ${plain(o.key)} `.includes(` ${asked} `);
      for (const { key } of [...openers.filter(isNamed), ...openers.filter((o) => !isNamed(o))].slice(0, MAX_SECTIONS)) {
        if (host.stopped()) return { kind: 'stopped' };
        const opened = await openSection(host, key);
        if (!opened) continue;
        control = find(opened.controls);
        if (control) {
          controls = opened.controls;
          break;
        }
        await closeSection(host, opened);
      }
    }
  }
  if (!control) return { kind: 'said', text: `I could not find a box for "${task.target}" on this site. Open the page where it can be changed, then ask me again.` };

  const refusal = host.refuse(control, task.value, null, said);
  if (refusal) return { kind: 'said', text: `I did not fill "${labelOf(control)}". Please type this one yourself on the left.` };
  const current = task.append ? (await host.value(control)).trim() : '';
  const value = current ? `${current.replace(/[,\s]+$/, '')}, ${task.value}` : task.value;
  const isChips = task.append && (control.role === 'combobox' || control.customCombobox);
  const ok = isChips
    ? (await host.addSkills(control, task.value.split(/\s*,\s*/))).length > 0
    : await host.type(control, value);
  if (!ok) return { kind: 'said', text: `"${labelOf(control)}" does not offer "${task.value}". Please choose it on the left.` };
  const name = labelOf(control);
  if (!task.save) return { kind: 'said', text: `I wrote "${task.value}" in "${name}". It is not saved yet. Say "save" and I press Save.` };
  const saved = await pressSave(host, await host.controls());
  if (saved.result === 'saved') return { kind: 'said', text: `Done. "${name}" is now "${value.slice(0, 200)}" and it is saved.` };
  if (saved.result === 'refused') return { kind: 'said', text: `I filled "${name}", but the site did not save it: ${saved.detail}` };
  if (saved.result === 'no_button') return { kind: 'said', text: `I filled "${name}", but found no Save button. Please save it on the left.` };
  return { kind: 'said', text: `I filled "${name}" and pressed Save, but the site did not confirm it. Please look on the left.` };
}
