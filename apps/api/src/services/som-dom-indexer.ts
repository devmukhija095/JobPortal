import type { Page } from 'playwright';

/**
 * Set-of-Marks (SoM) visual grounding & indexed DOM distillation.
 *
 * Implements public MIT-style browser-agent patterns (numbered element marks,
 * compact element maps, and page archetype classification) for ApplyPilot's
 * TypeScript + Playwright split-screen agent.
 */

export type PageArchetype =
  | 'login'
  | 'captcha'
  | 'cookie_wall'
  | 'settings_dashboard'
  | 'job_search'
  | 'job_listing'
  | 'application_form'
  | 'review_submit'
  | 'generic';

export interface DomMapControlInput {
  index: number;
  ref: string;
  tag: string;
  type: string;
  role: string;
  label: string;
  name: string;
  id: string;
  placeholder: string;
  required: boolean;
  checked?: boolean;
  offscreen?: boolean;
  groupLabel?: string;
  frameUrl?: string;
  options?: Array<{ value: string; text: string }>;
  customCombobox?: boolean;
  valuePreview: string;
  text: string;
  inSearchOrNavChrome?: boolean;
  box: { x: number; y: number; width: number; height: number };
}

export interface IndexedDomElement {
  id: number;
  controlIndex: number;
  ref: string;
  tag: string;
  role: string;
  type: string;
  text: string;
  label: string;
  placeholder: string;
  value: string;
  required: boolean;
  checked?: boolean;
  inViewport: boolean;
  isApplyAction: boolean;
  optionsPreview?: string[];
  frameUrl?: string;
  box: { x: number; y: number; width: number; height: number };
}

const APPLY_ACTION_RE =
  /\b(easy\s*apply|apply\s*(?:now|on|for|with|externally)?|quick\s*apply|submit(?:\s+(?:your\s+)?application)?|continue|next(?:\s+step)?|review(?:\s+your\s+application)?|save\s*(?:&|and)\s*continue|proceed)\b/i;

const COOKIE_WALL_RE =
  /\b(accept\s+all\s+cookies|reject\s+all|manage\s+cookies|cookie\s+settings|we\s+use\s+cookies)\b/i;

/** Assign compact 1-based Set-of-Marks indices to interactive controls. */
export function distillControlsToDomMap(
  controls: DomMapControlInput[],
  maxElements = 60,
): IndexedDomElement[] {
  const prioritized = [...controls].sort((a, b) => {
    const aApp = !a.inSearchOrNavChrome && ['input', 'select', 'textarea'].includes(a.tag);
    const bApp = !b.inSearchOrNavChrome && ['input', 'select', 'textarea'].includes(b.tag);
    if (aApp !== bApp) return aApp ? -1 : 1;

    const aApply = !a.inSearchOrNavChrome && APPLY_ACTION_RE.test(`${a.text} ${a.label}`);
    const bApply = !b.inSearchOrNavChrome && APPLY_ACTION_RE.test(`${b.text} ${b.label}`);
    if (aApply !== bApply) return aApply ? -1 : 1;

    const aVis = !a.offscreen;
    const bVis = !b.offscreen;
    if (aVis !== bVis) return aVis ? -1 : 1;

    return a.index - b.index;
  });

  const mapped: IndexedDomElement[] = [];
  for (const c of prioritized) {
    if (mapped.length >= maxElements) break;
    const cleanText = (c.text || '').replace(/\s+/g, ' ').trim().slice(0, 70);
    const cleanLabel = (c.groupLabel ? `${c.groupLabel}: ${c.label || cleanText}` : c.label || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90);
    const isApplyAction =
      !c.inSearchOrNavChrome &&
      (c.tag === 'button' || c.tag === 'a' || c.role === 'button' || c.type === 'submit') &&
      APPLY_ACTION_RE.test(`${cleanText} ${cleanLabel}`);

    mapped.push({
      id: mapped.length + 1,
      controlIndex: c.index,
      ref: c.ref,
      tag: c.tag,
      role: c.role || (c.customCombobox ? 'combobox' : c.type || c.tag),
      type: c.type,
      text: cleanText,
      label: cleanLabel,
      placeholder: (c.placeholder || '').slice(0, 60),
      value: (c.valuePreview || '').slice(0, 60),
      required: c.required,
      checked: c.checked,
      inViewport: !c.offscreen,
      isApplyAction,
      optionsPreview: c.options?.slice(0, 12).map((o) => o.text || o.value).filter(Boolean),
      frameUrl: c.frameUrl,
      box: c.box,
    });
  }

  return mapped;
}

/** Formats indexed DOM elements into a compact, token-efficient element map for LLMs. */
export function formatDomMapForPrompt(
  elements: IndexedDomElement[],
  maxChars = 4200,
): string {
  const lines: string[] = [];
  let total = 0;

  for (const el of elements) {
    const flags: string[] = [];
    if (el.required) flags.push('req');
    if (el.checked !== undefined) flags.push(el.checked ? 'checked' : 'unchecked');
    if (!el.inViewport) flags.push('below-fold');
    if (el.isApplyAction) flags.push('cta');

    const desc = el.label || el.text || el.placeholder || el.type;
    const valPart = el.value ? ` val="${el.value}"` : el.tag === 'input' || el.tag === 'textarea' ? ' (empty)' : '';
    const optPart =
      el.optionsPreview && el.optionsPreview.length > 0
        ? ` opts=[${el.optionsPreview.slice(0, 6).join('|')}]`
        : '';
    const flagPart = flags.length > 0 ? ` {${flags.join(',')}}` : '';
    const line = `[${el.id}] (ctrl=${el.controlIndex}) <${el.tag}${el.type && el.type !== el.tag ? `:${el.type}` : ''}> "${desc}"${valPart}${optPart}${flagPart}`;
    if (total + line.length + 1 > maxChars) break;
    lines.push(line);
    total += line.length + 1;
  }

  return lines.join('\n');
}

/** Classifies what kind of page the browser is currently displaying. */
export function detectPageArchetype(params: {
  url: string;
  title: string;
  bodyText: string;
  controls: DomMapControlInput[];
  hasLoginGate?: boolean;
  hasCaptchaGate?: boolean;
}): PageArchetype {
  if (params.hasCaptchaGate) return 'captcha';
  if (
    params.hasLoginGate ||
    /(\/login|\/signin|\/sign-in|\/auth\b|\/nlogin|accounts\.google)/i.test(params.url)
  ) {
    return 'login';
  }

  const nonChrome = params.controls.filter((c) => !c.inSearchOrNavChrome);
  const formInputs = nonChrome.filter(
    (c) =>
      (['input', 'textarea', 'select'].includes(c.tag) || c.role === 'combobox' || c.customCombobox) &&
      !['search', 'hidden', 'submit', 'button'].includes(c.type),
  );
  const hasSubmitBtn = nonChrome.some(
    (c) =>
      (c.tag === 'button' || c.type === 'submit' || c.role === 'button') &&
      /\b(submit(?:\s+(?:your\s+)?application)?|send\s+application|finish\s+application)\b/i.test(
        `${c.text} ${c.label}`,
      ),
  );
  const hasFileInput = formInputs.some((c) => c.type === 'file');
  const hasApplyCta = nonChrome.some(
    (c) =>
      (c.tag === 'button' || c.tag === 'a' || c.role === 'button') &&
      /\b(easy\s*apply|apply\s*now|apply\s+on\s+company|apply\s+with\s+indeed|quick\s*apply|apply\s+for\s+this\s+job)\b/i.test(
        `${c.text} ${c.label}`,
      ),
  );

  if (hasSubmitBtn && (formInputs.length >= 1 || /review\s+your\s+application/i.test(params.bodyText))) {
    return formInputs.length === 0 ? 'review_submit' : 'application_form';
  }
  if (hasFileInput || formInputs.length >= 2) {
    return 'application_form';
  }
  if (/(\/settings\/account|\/account\/settings|\/dashboard|\/mnjuser\/homepage|\/myjobs)/i.test(params.url)) {
    return 'settings_dashboard';
  }
  if (hasApplyCta) {
    return 'job_listing';
  }
  if (/(jobs\?|\/jobs\/search|-jobs\b|\/search-jobs|q=|keywords=)/i.test(params.url)) {
    return 'job_search';
  }
  if (
    COOKIE_WALL_RE.test(params.bodyText.slice(0, 1400)) &&
    nonChrome.some((c) => /accept\s+all|reject\s+all/i.test(`${c.text} ${c.label}`))
  ) {
    return 'cookie_wall';
  }

  return 'generic';
}

const SOM_OVERLAY_ID = '__ap_som_overlay_v1';

/**
 * Injects temporary numbered Set-of-Marks badges onto the live viewport,
 * takes a JPEG screenshot for multimodal LLMs, and cleans up in finally.
 */
export async function captureSetOfMarksJpeg(
  page: Page,
  elements: IndexedDomElement[],
  quality = 66,
): Promise<string | null> {
  if (page.isClosed()) return null;
  const visibleMarks = elements
    .filter((el) => el.inViewport && el.box.width >= 8 && el.box.height >= 8)
    .slice(0, 40)
    .map((el) => ({
      id: el.id,
      x: el.box.x,
      y: el.box.y,
      w: el.box.width,
      h: el.box.height,
      tone: el.isApplyAction
        ? 'cta'
        : el.required && !el.value
          ? 'req'
          : 'std',
    }));

  try {
    if (visibleMarks.length > 0) {
      await page
        .evaluate(
          ({ overlayId, marks }) => {
            const existing = document.getElementById(overlayId);
            if (existing) existing.remove();
            const root = document.createElement('div');
            root.id = overlayId;
            root.style.position = 'fixed';
            root.style.inset = '0';
            root.style.pointerEvents = 'none';
            root.style.zIndex = '2147483647';
            root.style.overflow = 'hidden';

            for (const m of marks) {
              const color =
                m.tone === 'cta' ? '#059669' : m.tone === 'req' ? '#d97706' : '#204887';
              const box = document.createElement('div');
              box.style.position = 'fixed';
              box.style.left = `${Math.max(0, m.x)}px`;
              box.style.top = `${Math.max(0, m.y)}px`;
              box.style.width = `${Math.max(10, m.w)}px`;
              box.style.height = `${Math.max(10, m.h)}px`;
              box.style.border = `1.5px solid ${color}`;
              box.style.borderRadius = '4px';
              box.style.boxSizing = 'border-box';
              box.style.pointerEvents = 'none';

              const badge = document.createElement('span');
              badge.textContent = String(m.id);
              badge.style.position = 'absolute';
              badge.style.left = '-1px';
              badge.style.top = m.y > 16 ? '-15px' : '0px';
              badge.style.background = color;
              badge.style.color = '#ffffff';
              badge.style.fontFamily = 'ui-monospace, SFMono-Regular, monospace';
              badge.style.fontSize = '10px';
              badge.style.fontWeight = '700';
              badge.style.lineHeight = '14px';
              badge.style.padding = '0 4px';
              badge.style.borderRadius = '3px';
              badge.style.boxShadow = '0 1px 2px rgba(0,0,0,0.35)';
              badge.style.pointerEvents = 'none';

              box.appendChild(badge);
              root.appendChild(box);
            }

            document.documentElement.appendChild(root);
          },
          { overlayId: SOM_OVERLAY_ID, marks: visibleMarks },
        )
        .catch(() => undefined);
    }

    const buf = await page.screenshot({ type: 'jpeg', quality });
    return buf.toString('base64');
  } catch {
    return null;
  } finally {
    await page
      .evaluate((overlayId) => {
        document.getElementById(overlayId)?.remove();
      }, SOM_OVERLAY_ID)
      .catch(() => undefined);
  }
}
