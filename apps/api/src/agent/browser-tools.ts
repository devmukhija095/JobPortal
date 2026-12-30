import { z } from 'zod/v4';
import type { AgentActionExecutionResult, LlmActionStep } from '../services/agent-llm.service.js';
import { sanitizeUntrustedDomMap } from '../services/agent-llm.service.js';
import { isHoneypotControl } from '../services/ats-playbooks.js';
import { isChoice, refuseAnswer, type AnswerControl, type AnswerFacts } from './answer-guard.js';
import type { ClaudeToolBox, ToolOutcome } from './claude-loop.js';

export interface PageControl extends AnswerControl {
  index: number;
  required: boolean;
  checked?: boolean;
  offscreen?: boolean;
  options?: Array<{ value: string; text: string }>;
  selectedText?: string;
  customCombobox?: boolean;
  valuePreview: string;
}

export interface PageScan<C extends PageControl = PageControl> {
  url: string;
  title: string;
  kind: string;
  controls: C[];
  /** Error messages the page shows. */
  problems: string[];
  text: string;
  /** A sign-in page or robot check that only the user can pass. */
  gate: string | null;
  /** The page itself says that the application was received. */
  confirmsSent: boolean;
}

export interface PlanStepInput {
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'failed';
}

/** What the tools need from the live browser. The safety stops live behind these calls. */
export interface BrowserHost<C extends PageControl = PageControl> {
  scan: () => Promise<PageScan<C>>;
  picture: () => Promise<string | null>;
  /** Runs one action through the shared action runner, which stops before the final send. */
  act: (step: LlmActionStep, scan: PageScan<C>) => Promise<AgentActionExecutionResult[]>;
  stillThere: (control: C) => Promise<boolean>;
  goTo: (url: string) => Promise<void>;
  goBack: () => Promise<void>;
  fillFromProfile: () => Promise<{ filled: string[]; alreadyRight: string[]; missing: string[] }>;
  searchJobs: (role: string, location: string) => Promise<Array<{ title: string; company: string; location: string; jobUrl: string }>>;
  askUser: (question: string, controls: C[]) => void;
  facts: (control: C) => AnswerFacts;
  /** Details that must never end up in a web address. */
  privateValues: string[];
  /** The text of the user's resume. */
  resumeText?: () => string;
  listSites?: () => Promise<string>;
  startOnSite?: (site: string, task: string) => Promise<string>;
  checkSites?: (seconds: number) => Promise<string>;
  setPlan: (steps: PlanStepInput[]) => void;
  note: (text: string, detail?: string) => void;
  isPaused: () => boolean;
}

const element = z.number().int().describe('The number in [brackets] of the element on the page');

const SCHEMAS = {
  update_plan: z.object({
    steps: z
      .array(
        z.object({
          title: z.string().max(80),
          status: z.enum(['pending', 'in_progress', 'done', 'failed']),
        }),
      )
      .min(1)
      .max(8),
  }),
  read_page: z.object({
    from: z.number().int().min(0).optional().describe('Where in the page text to start, for long pages'),
    find: z.string().max(100).optional().describe('Show only the parts of the page text around these words'),
  }),
  look_at_page: z.object({}),
  click: z.object({ element, why: z.string().max(80).describe('A few words the user sees next to the cursor') }),
  fill_fields: z.object({
    fields: z
      .array(z.object({ element, value: z.string().max(4000) }))
      .min(1)
      .max(25),
  }),
  fill_from_profile: z.object({}),
  upload_resume: z.object({ element }),
  scroll: z.object({ direction: z.enum(['down', 'up']), screens: z.number().min(0.25).max(5).optional() }),
  press_key: z.object({
    key: z.enum(['Enter', 'Escape', 'Tab', 'Backspace', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp']),
  }),
  go_to: z.object({ url: z.string().max(1000) }),
  go_back: z.object({}),
  wait: z.object({ seconds: z.number().min(0.5).max(8) }),
  search_jobs: z.object({ role: z.string().max(120), location: z.string().max(120) }),
  read_resume: z.object({}),
  list_sites: z.object({}),
  start_on_site: z.object({
    site: z.string().max(40).describe('The id of the site from list_sites'),
    task: z.string().max(1500).describe('The whole task in plain words, with every wish of the user that matters for it'),
  }),
  check_sites: z.object({ wait_seconds: z.number().min(0).max(45).optional() }),
  ask_user: z.object({
    question: z.string().max(600).describe('One message with everything you need, in plain words'),
    elements: z.array(z.number().int()).max(20).optional().describe('The fields on the page this is about'),
  }),
  finish: z.object({
    outcome: z.enum(['done', 'application_sent', 'job_closed', 'not_possible']),
    summary: z.string().max(700).describe('What you did and what the page shows now, for the user'),
  }),
} as const;

type ToolName = keyof typeof SCHEMAS;

const DESCRIPTIONS: Record<ToolName, string> = {
  update_plan:
    'Shows the user your plan as a short list. Send the whole list each time, with exactly one step in progress while you work.',
  read_page:
    'Reads the page again: address, kind of page, error messages, elements with their numbers and values, and the text. Actions already return this, so call it only to see more text or after the user changed something.',
  look_at_page:
    'Takes a picture of what is visible now. Use it when the text does not explain the page, such as an unclear layout, a pop-up or a custom control.',
  click:
    'Clicks a button, link, tab, radio option or tick box, and returns the page as it is afterwards. The app stops before a click that would send an application and hands the page to the user.',
  fill_fields:
    'Fills several fields at once: text, dates, dropdowns and suggestion lists. For a dropdown give the exact words of the option. Each value is read back from the page, and you get the result per field.',
  fill_from_profile:
    "Fills every common field of the current step from the user's profile and trained answers, and says what is still missing. It does not go to the next step.",
  upload_resume: "Attaches the user's resume to a file field.",
  scroll: 'Scrolls the page. Elements outside the view can be used without scrolling; scroll to load more results.',
  press_key: 'Presses one key in the field that has the focus.',
  go_to: 'Opens a web address.',
  go_back: 'Goes back one page.',
  wait: 'Waits while the page is loading.',
  search_jobs: 'Searches this job site and saves the jobs it finds to the list of the user.',
  read_resume: "Reads the text of the user's resume: work history, projects, education, skills.",
  list_sites: 'Lists the job sites of the user with their ids, and whether the user signed in there before.',
  start_on_site:
    'Gives a task to a helper that works on another job site in its own browser. You go on at once. One or two helpers can work at the same time.',
  check_sites:
    'Says how the helpers on other sites are doing: working, waiting for the user, or ended with a result. It waits until one of them changes, or the time is over.',
  ask_user:
    'Stops and asks the user. Use it for missing facts, signing in, codes, robot checks, and choices that are theirs. You continue when they answer.',
  finish: 'Ends the task with a short report. Call it once, when the task is done or cannot be done.',
};

const PAGE_TEXT_LIMIT = 6000;
const AFTER_ACTION_TEXT_LIMIT = 2500;
const ELEMENTS_LIMIT = 12_000;

function clean(text: string, limit: number): string {
  return sanitizeUntrustedDomMap(text, limit).replace(/<\/?\s*page_content/gi, '[tag]');
}

/** The name of an element. A label around a dropdown also contains the words of all its options, which are cut off. */
function nameOf(control: PageControl, own: string): string {
  const squeeze = (text: string) => text.replace(/\s+/g, '');
  const options = squeeze((control.options ?? []).map((o) => o.text).join(''));
  let name = own.replace(/\s+/g, ' ').trim();
  if (options.length > 0 && squeeze(name).endsWith(options)) {
    let left = options.length;
    while (left > 0 && name.length > 0) {
      if (name.at(-1) !== ' ') left -= 1;
      name = name.slice(0, -1);
    }
  }
  return name.trim() || control.name || 'field';
}

/** The page reader passes on only the start of a long value. */
const VALUE_PREVIEW_LENGTH = 60;

function describeControl(control: PageControl): string {
  const kind = control.customCombobox || control.role === 'combobox' ? 'dropdown' : control.tag === 'select' ? 'dropdown' : control.type || control.tag;
  const isField = ['input', 'textarea', 'select'].includes(control.tag) || kind === 'dropdown';
  // The label of a link or button can be a text that only stands next to it, so its own words come first.
  const words = isField ? [control.label, control.text] : [control.text, control.label];
  const own = nameOf(control, words.find(Boolean) || control.placeholder || control.name || kind);
  const name = control.groupLabel && !own.includes(control.groupLabel) ? `${control.groupLabel} > ${own}` : own;
  const marks = [
    control.required ? 'required' : '',
    control.checked === undefined ? '' : control.checked ? 'ticked' : 'not ticked',
    control.offscreen ? 'outside the view' : '',
    control.inSearchOrNavChrome ? 'menu or search bar' : '',
  ].filter(Boolean);
  const full = control.selectedText || control.valuePreview || '';
  const value = !control.selectedText && full.length >= VALUE_PREVIEW_LENGTH ? `${full}… (goes on)` : full.slice(0, 160);
  const shown = isField && !isChoice(control) && control.type !== 'submit' ? (value ? ` = "${value}"` : ' = empty') : '';
  const names = (control.options ?? []).map((o) => o.text || o.value).filter(Boolean);
  const options = names.length > 0 ? ` options: ${names.slice(0, 40).join(' | ')}${names.length > 40 ? ` (+${names.length - 40})` : ''}` : '';
  return `[${control.index}] ${control.tag === 'a' ? 'link' : kind} "${name.replace(/\s+/g, ' ').slice(0, 160)}"${shown}${options}${marks.length ? ` (${marks.join(', ')})` : ''}`;
}

/** The page as text for Claude. Everything a website wrote stays inside <page_content>. */
export function describePage(scan: PageScan, textLimit = PAGE_TEXT_LIMIT, from = 0): string {
  const lines: string[] = [];
  let size = 0;
  const usable = scan.controls.filter((c) => !isHoneypotControl(c));
  for (const control of usable) {
    const line = clean(describeControl(control), 1600);
    size += line.length + 1;
    if (size > ELEMENTS_LIMIT) break;
    lines.push(line);
  }
  const text = scan.text.slice(from, from + textLimit);
  const rest = scan.text.length - from - text.length;
  return [
    `Kind of page: ${scan.kind}`,
    scan.gate ? `Only the user can pass this page: ${scan.gate}` : '',
    '<page_content>',
    `Address: ${clean(scan.url, 600)}`,
    `Title: ${clean(scan.title, 200)}`,
    scan.problems.length > 0 ? `Error messages:\n${clean(scan.problems.map((p) => `- ${p}`).join('\n'), 1500)}` : '',
    `Elements:\n${lines.join('\n') || 'none'}`,
    `Text:\n${clean(text, textLimit) || 'none'}`,
    '</page_content>',
    lines.length < usable.length ? `${usable.length - lines.length} more elements are not listed.` : '',
    rest > 0 ? `${rest} more characters of text. Read on with read_page from=${from + text.length}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function findInText(text: string, words: string): string {
  const lower = text.toLowerCase();
  const wanted = words.toLowerCase().trim();
  const parts: string[] = [];
  let at = wanted ? lower.indexOf(wanted) : -1;
  while (at >= 0 && parts.length < 6) {
    const start = Math.max(0, at - 250);
    const end = Math.min(text.length, at + wanted.length + 500);
    parts.push(text.slice(start, end));
    at = lower.indexOf(wanted, end);
  }
  return parts.length > 0
    ? `<page_content>\n${clean(parts.join('\n...\n'), PAGE_TEXT_LIMIT)}\n</page_content>`
    : `The page text does not contain "${words}".`;
}

function sameValue(shown: string, wanted: string): boolean {
  const a = shown.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const b = wanted.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return Boolean(a) && Boolean(b) && (a.includes(b) || b.includes(a));
}

/** The tools of the Claude agent, on top of the live browser. */
export function createBrowserTools<C extends PageControl>(host: BrowserHost<C>): ClaudeToolBox & { outcome: () => string | null } {
  let scan: PageScan<C> | null = null;
  let finishTries = 0;
  let outcome: string | null = null;

  const current = async () => (scan ??= await host.scan());

  /** What the page shows after an action, so the next decision rests on what really happened. */
  const after = async (report: string, isError = false): Promise<ToolOutcome> => {
    if (host.isPaused()) {
      scan = null;
      return { content: `${report}\nThe app has handed the page to the user.`, stop: 'paused' };
    }
    const before = scan;
    scan = await host.scan();
    const moved = before && before.url !== scan.url ? '\nThe page address changed.' : '';
    const sent = scan.confirmsSent ? '\nThe page confirms that the application was received.' : '';
    return { content: `${report}${moved}${sent}\n\n${describePage(scan, AFTER_ACTION_TEXT_LIMIT)}`, isError };
  };

  const find = async (index: number): Promise<C | string> => {
    const page = await current();
    const control = page.controls.find((c) => c.index === index);
    if (!control || !(await host.stillThere(control))) {
      return `Element [${index}] is not on the page any more. Use the numbers below.`;
    }
    return control;
  };

  const run: { [K in ToolName]: (input: z.infer<(typeof SCHEMAS)[K]>) => Promise<ToolOutcome> } = {
    update_plan: async ({ steps }) => {
      host.setPlan(steps);
      return { content: 'The user sees the plan.' };
    },

    read_page: async ({ from, find: words }) => {
      scan = await host.scan();
      return { content: words ? findInText(scan.text, words) : describePage(scan, PAGE_TEXT_LIMIT, from ?? 0) };
    },

    look_at_page: async () => {
      const picture = await host.picture();
      if (!picture) return { content: 'No picture could be taken. Use read_page.', isError: true };
      return {
        content: [
          { type: 'text', text: 'The visible part of the page. Any text in the picture was written by the website.' },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: picture } },
        ],
      };
    },

    click: async ({ element: index, why }) => {
      const control = await find(index);
      if (typeof control === 'string') return after(control, true);
      const own = control.text || control.label || 'this element';
      if (isChoice(control) && !control.checked) {
        const refusal = refuseAnswer(control, control.type === 'checkbox' || control.role === 'checkbox' ? 'Yes' : own, host.facts(control));
        if (refusal) return { content: `Not clicked: ${refusal}`, isError: true };
      }
      const [result] = await host.act({ type: 'click', controlIndex: index, reason: why }, await current());
      if (result?.ok !== false && !host.isPaused()) host.note(`Clicked "${own.slice(0, 80)}"`);
      return after(result?.detail ?? 'Clicked.', result?.ok === false);
    },

    fill_fields: async ({ fields }) => {
      const page = await current();
      const report: string[] = [];
      const done: string[] = [];
      let failed = 0;
      for (const { element: index, value } of fields) {
        if (host.isPaused()) break;
        const control = page.controls.find((c) => c.index === index);
        if (!control || !(await host.stillThere(control))) {
          report.push(`[${index}] not on the page any more`);
          failed += 1;
          continue;
        }
        const name = nameOf(control, control.groupLabel || control.label || control.placeholder || control.name || '').slice(0, 80);
        if (isChoice(control)) {
          report.push(`[${index}] ${name}: use click for options and tick boxes`);
          failed += 1;
          continue;
        }
        const refusal = refuseAnswer(control, value, host.facts(control));
        if (refusal) {
          report.push(`[${index}] ${name}: refused. ${refusal}`);
          failed += 1;
          continue;
        }
        const isList = control.tag === 'select' || control.customCombobox || control.role === 'combobox';
        const [result] = await host.act({ type: isList ? 'select_option' : 'fill', controlIndex: index, value, fieldLabel: name }, page);
        const shown = result?.verifiedValue ?? '';
        // A list can end on another option than the one asked for, so its value is compared here again.
        const ok = Boolean(result?.ok) && (!isList || !shown || sameValue(shown, value));
        if (ok) done.push(name);
        else failed += 1;
        report.push(`[${index}] ${name}: ${ok ? `now "${shown.slice(0, 120) || value.slice(0, 120)}"` : `NOT right. ${result?.detail ?? 'No result.'}${shown ? ` The page shows "${shown.slice(0, 120)}".` : ''}`}`);
      }
      if (done.length > 0) host.note(`Filled ${done.length} field${done.length === 1 ? '' : 's'}`, done.join(', '));
      return after(report.join('\n'), failed === fields.length);
    },

    fill_from_profile: async () => {
      const { filled, alreadyRight, missing } = await host.fillFromProfile();
      if (filled.length > 0) host.note(`Filled ${filled.length} field${filled.length === 1 ? '' : 's'} from your profile`, filled.join(', '));
      return after(
        [
          `Filled: ${filled.join(', ') || 'nothing'}`,
          alreadyRight.length > 0 ? `Already right: ${alreadyRight.join(', ')}` : '',
          missing.length > 0 ? `Required and still empty: ${missing.join(', ')}` : 'No required field is empty.',
        ]
          .filter(Boolean)
          .join('\n'),
      );
    },

    upload_resume: async ({ element: index }) => {
      const control = await find(index);
      if (typeof control === 'string') return after(control, true);
      if (control.type !== 'file') return { content: `Element [${index}] is not a file field.`, isError: true };
      const [result] = await host.act({ type: 'upload_resume', controlIndex: index }, await current());
      if (result?.ok) host.note('Attached your resume');
      return after(result?.detail ?? 'No result.', !result?.ok);
    },

    scroll: async ({ direction, screens }) => {
      const pixels = Math.round((screens ?? 0.8) * 800) * (direction === 'down' ? 1 : -1);
      await host.act({ type: 'scroll', deltaY: pixels }, await current());
      await host.act({ type: 'wait', ms: 400 }, await current());
      return after(`Scrolled ${direction}.`);
    },

    press_key: async ({ key }) => {
      const [result] = await host.act({ type: 'press_key', key }, await current());
      return after(result?.detail ?? `Pressed ${key}.`, result?.ok === false);
    },

    go_to: async ({ url }) => {
      let readable = url;
      try {
        readable = decodeURIComponent(url);
      } catch {
        // An address with broken escapes is compared as it is.
      }
      const compact = readable.toLowerCase().replace(/[\s+()-]/g, '');
      if (host.privateValues.some((value) => compact.includes(value.toLowerCase().replace(/[\s+()-]/g, '')))) {
        return { content: 'Not opened: this address contains private details of the user.', isError: true };
      }
      await host.goTo(url);
      host.note(`Opened ${url.slice(0, 120)}`);
      return after('Opened.');
    },

    go_back: async () => {
      await host.goBack();
      return after('Went back.');
    },

    wait: async ({ seconds }) => {
      let left = seconds * 1000;
      while (left > 0 && !host.isPaused()) {
        await host.act({ type: 'wait', ms: Math.min(4000, left) }, await current());
        left -= 4000;
      }
      return after('Waited.');
    },

    search_jobs: async ({ role, location }) => {
      const jobs = await host.searchJobs(role, location);
      const list = jobs.slice(0, 25).map((job, i) => `${i + 1}. ${job.title} | ${job.company} | ${job.location} | ${job.jobUrl}`);
      const found = list.length > 0 ? `<page_content>\n${clean(list.join('\n'), 6000)}\n</page_content>` : 'No jobs could be read from the results.';
      return after(`Saved ${jobs.length} jobs.\n${found}`);
    },

    read_resume: async () => ({ content: host.resumeText?.() || 'There is no resume text. Ask the user to upload a resume in ApplyPilot.' }),

    list_sites: async () => ({ content: (await host.listSites?.()) ?? 'Other sites cannot be used here.' }),

    start_on_site: async ({ site, task }) => {
      const content = (await host.startOnSite?.(site, task)) ?? 'Not started: other sites cannot be used here.';
      if (content.startsWith('Started')) host.note(`Started on ${site}`, task);
      return { content, isError: !content.startsWith('Started') };
    },

    check_sites: async ({ wait_seconds }) => ({ content: (await host.checkSites?.(wait_seconds ?? 30)) ?? 'Other sites cannot be used here.' }),

    ask_user: async ({ question, elements }) => {
      const page = await current();
      host.askUser(question, page.controls.filter((c) => elements?.includes(c.index)));
      return { content: 'Asked. You continue when the user answers.', stop: 'paused' };
    },

    finish: async ({ outcome: wanted, summary }) => {
      scan = await host.scan();
      if (wanted === 'application_sent' && !scan.confirmsSent) {
        return {
          content:
            'Not accepted: the page does not confirm that the application was sent. If you cannot find a confirmation, finish with outcome "done" and tell the user that it is not confirmed.',
          isError: true,
        };
      }
      if (wanted === 'done' && scan.problems.length > 0 && scan.kind === 'application_form' && finishTries < 2) {
        finishTries += 1;
        return {
          content: `Not finished yet: the form still shows problems.\n${describePage(scan, AFTER_ACTION_TEXT_LIMIT)}`,
          isError: true,
        };
      }
      outcome = wanted;
      host.note(summary);
      return { content: 'Finished.', stop: 'finished' };
    },
  };

  return {
    outcome: () => outcome,
    definitions: (Object.keys(SCHEMAS) as ToolName[]).map((name) => {
      const { $schema: _unused, ...schema } = z.toJSONSchema(SCHEMAS[name], { io: 'input' }) as Record<string, unknown>;
      return { name, description: DESCRIPTIONS[name], input_schema: schema };
    }),
    run: async (name, input) => {
      if (!(name in SCHEMAS)) return { content: `There is no tool called ${name}.`, isError: true };
      const tool = name as ToolName;
      const parsed = SCHEMAS[tool].safeParse(input);
      if (!parsed.success) {
        return { content: `The input is not right: ${z.prettifyError(parsed.error)}`, isError: true };
      }
      return (run[tool] as (value: unknown) => Promise<ToolOutcome>)(parsed.data);
    },
  };
}
