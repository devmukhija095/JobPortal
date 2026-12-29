/**
 * Strict semantic classifier for application form fields.
 *
 * Replaces loose substring matching ("role" inside a bot check, "gitlab" inside
 * a prior-employment question, "experience" inside an essay prompt) with
 * whole-label / canonical-question matching so unknown, yes/no, skill-specific,
 * and open-ended prompts are always asked instead of guessed.
 */

export type KnownFieldId =
  | 'dob'
  | 'age'
  | 'gender'
  | 'nationality'
  | 'languages'
  | 'disability'
  | 'veteran'
  | 'postal_code'
  | 'street_address'
  | 'state'
  | 'country'
  | 'email'
  | 'phone'
  | 'first_name'
  | 'last_name'
  | 'full_name'
  | 'linkedin_url'
  | 'github_url'
  | 'portfolio_url'
  | 'current_ctc'
  | 'expected_ctc'
  | 'notice_period'
  | 'years_experience'
  | 'current_location'
  | 'relocate'
  | 'work_authorization'
  | 'visa_sponsorship'
  | 'work_mode'
  | 'current_company'
  | 'field_of_study'
  | 'highest_degree'
  | 'university'
  | 'graduation_year'
  | 'cgpa'
  | 'role_title'
  | 'skills'
  | 'start_date'
  | 'referral_source'
  | 'achievements'
  | 'summary'
  | 'cover_letter';

export type QuestionMatchResult =
  | { kind: 'field'; field: KnownFieldId; exact: boolean }
  | { kind: 'yes_no' }
  | { kind: 'open_text' }
  | { kind: 'unknown' };

export interface QuestionControlLike {
  tag: string;
  type: string;
  role?: string;
  label: string;
  groupLabel?: string;
  placeholder?: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  dataTestId?: string;
  options?: Array<{ value: string; text: string }>;
}

/** Strips required markers (* and Lever's ✱), parenthetical tags, trailing punctuation, and extra spaces. */
export function cleanQuestionLabel(raw: string): string {
  return (raw || '')
    .replace(/[\u2731\u2732\uFE61*]+/g, ' ')
    .replace(/\(\s*(?:optional|required|if applicable)\s*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\brequired\b(?=\s*$)/gi, ' ')
    .replace(/[?:;!.,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strip concatenated <option> text accidentally captured inside a select's label. */
export function stripSelectOptionText(label: string, options?: Array<{ value: string; text: string }>): string {
  if (!label || !options?.length) return label;
  const optJoined = options
    .map((o) => o.text.trim())
    .filter(Boolean)
    .join('');
  if (optJoined && label.includes(optJoined)) {
    return label.replace(optJoined, '').trim();
  }
  let cleaned = label;
  for (const o of options) {
    const t = o.text.trim();
    if (t.length >= 2 && cleaned.endsWith(t)) {
      cleaned = cleaned.slice(0, cleaned.length - t.length).trim();
    }
  }
  return cleaned;
}

function normalizeForMatch(raw: string): string {
  return cleanQuestionLabel(raw)
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const OPEN_TEXT_PROMPT_RE =
  /\b(?:explain|describe|elaborate|tell\s+us|why\s+(?:do|would|should|are|did|is)|share\s+(?:a|an|your)|give\s+an?\s+example|how\s+would\s+you|how\s+do\s+you|how\s+have\s+you|what\s+makes\s+you|walk\s+us\s+through|confirm\s+(?:that\s+)?you\s+are|not\s+a\s+bot|auto[-\s]?applying|type\s+the\s+word|proudest|favorite|favourite|challenge|accomplishment\s+you|essay|in\s+your\s+own\s+words|accessible\s+experience|user\s+experience|customer\s+experience)\b/i;

const GENERIC_YES_NO_RE =
  /^(?:have|has|had|do|does|did|are|is|were|was|can|could|will|would|should|may)\s+(?:you|your|this|we)\b/i;

const SKILL_SPECIFIC_EXP_RE =
  /(?:\byears?\s+(?:of\s+)?(?:hands[-\s]?on\s+)?(?:experience|exp)?\s*(?:with|in|using|on)\s+[a-z0-9+#.-]+|\bhow\s+many\s+years?\s+(?:of\s+)?(?!of\b|total\b|relevant\b|work\b|professional\b|overall\b|experience\b|exp\b)[a-z0-9+#.-]+(?:\s+(?!of\b|total\b|relevant\b|work\b|professional\b|overall\b)[a-z0-9+#.-]+)?\s+(?:experience|exp)\b|\b(?:experience|exp)\s+(?:with|in|using|building|working\s+with)\s+[a-z0-9+#.-]+)/i;

/** Words that show the question is about another person or an organisation, not about the candidate. */
const OTHER_PARTY_RE =
  /\b(?:managers?|manager's|supervisors?|recruiters?|referees?|references?|referrer|referred|referral|emergency|hr|company|employers?|organi[sz]ation|school|college|university|parents?|father|mother|spouse|guardian|next\s+of\s+kin|nominee|friend|colleague|preferred|previous|former|maiden|middle)\b/i;

const AUTOCOMPLETE_MAP: Record<string, KnownFieldId> = {
  email: 'email',
  tel: 'phone',
  'tel-national': 'phone',
  'tel-local': 'phone',
  'given-name': 'first_name',
  'family-name': 'last_name',
  name: 'full_name',
  bday: 'dob',
  sex: 'gender',
  'postal-code': 'postal_code',
  'street-address': 'street_address',
  'address-line1': 'street_address',
  'address-level1': 'state',
  'address-level2': 'current_location',
  country: 'country',
  'country-name': 'country',
};

const EXACT_FIELD_PATTERNS: Array<{ field: KnownFieldId; re: RegExp }> = [
  {
    field: 'dob',
    re: /^(?:(?:what is your )?(?:date of birth|dob|birth ?date|birthday))$/,
  },
  {
    field: 'age',
    re: /^(?:(?:what is your )?(?:current )?age|your age)$/,
  },
  {
    field: 'gender',
    re: /^(?:(?:what is your )?(?:gender|sex)(?: identity)?)$/,
  },
  {
    field: 'nationality',
    re: /^(?:(?:what is your )?(?:nationality|citizenship)(?: status)?)$/,
  },
  {
    field: 'languages',
    re: /^(?:languages?(?: known| spoken)?|spoken languages?|what languages do you speak)$/,
  },
  {
    field: 'disability',
    re: /^(?:disability(?: status)?|voluntary self identification of disability)$/,
  },
  {
    field: 'veteran',
    re: /^(?:veteran(?: status)?|military(?: service| status)?|protected veteran(?: status)?)$/,
  },
  {
    field: 'postal_code',
    re: /^(?:(?:zip|postal|pin)(?: ?code)?|(?:zip|postal|pin) ?\/ ?(?:zip|postal|pin)(?: ?code)?|postcode)$/,
  },
  {
    field: 'street_address',
    re: /^(?:street(?: address)?|address(?: line ?1)?|mailing address|home address|residential address|permanent address|current address)$/,
  },
  {
    field: 'state',
    re: /^(?:state|province|region|state \/ province|state\/province|state\/region)$/,
  },
  {
    field: 'country',
    re: /^(?:country|country\/region|country \/ region|(?:what is your )?(?:current )?country(?: of residence)?)$/,
  },
  {
    field: 'email',
    re: /^(?:(?:your |contact |work |personal )?e ?mail(?: address| id)?)$/,
  },
  {
    field: 'phone',
    re: /^(?:(?:your |contact |mobile |cell |phone |telephone |whatsapp )?(?:phone|mobile|cell|telephone|whatsapp|contact)(?: number| no\.?)?|tel)$/,
  },
  {
    field: 'first_name',
    re: /^(?:(?:legal )?first ?name|given ?name|fname)$/,
  },
  {
    field: 'last_name',
    re: /^(?:(?:legal )?last ?name|family ?name|surname|lname)$/,
  },
  {
    field: 'full_name',
    re: /^(?:(?:your |legal |candidate )?full ?name|candidate name|applicant name|name)$/,
  },
  {
    field: 'linkedin_url',
    re: /^(?:linkedin(?: profile| url| link| handle)?|your linkedin)$/,
  },
  {
    field: 'github_url',
    re: /^(?:github(?: profile| url| link)?|gitlab(?: profile| url| link)?|github \/ gitlab(?: url)?|github or gitlab(?: url)?|code repository(?: url)?)$/,
  },
  {
    field: 'portfolio_url',
    re: /^(?:portfolio(?: url| link| website)?|(?:personal )?website(?: url| link)?|personal site|portfolio \/ website|website \/ portfolio|other website|blog(?: url)?)$/,
  },
  {
    field: 'current_ctc',
    re: /^(?:(?:what is your )?(?:current|present) (?:monthly |annual |yearly )?(?:ctc|salary|compensation|pay|package)(?: in (?:inr|lpa|lakhs?|usd|months?|per month|per annum|annual|yearly|rupees?))?|(?:current|present)(?: ctc| salary)(?: \(.*\))?)$/,
  },
  {
    field: 'expected_ctc',
    re: /^(?:(?:what (?:is|are) your )?(?:expected|desired|target) (?:monthly |annual |yearly )?(?:ctc|salary|compensation|pay|package)(?: in (?:inr|lpa|lakhs?|usd|months?|per month|per annum|annual|yearly|rupees?))?|salary expectations?(?: \(.*\))?|(?:expected|desired)(?: ctc| salary)(?: \(.*\))?)$/,
  },
  {
    field: 'notice_period',
    re: /^(?:(?:what is your )?(?:current )?notice(?: period)?(?: in (?:days?|weeks?|months?))?(?: \(.*\))?|notice period days?)$/,
  },
  {
    field: 'years_experience',
    re: /^(?:how many years of (?:total |relevant |work |professional |overall )?experience(?: do you have)?|(?:total |overall |relevant |work |professional )?(?:years of (?:work |professional |relevant )?experience(?: range| band)?|experience(?: range| band| \(?(?:in )?(?:years?|yrs?)\)?)?|years? experience(?: range| band)?|yoe|exp(?: \(?(?:years?|yrs?)\)?)?))$/,
  },
  {
    field: 'current_location',
    re: /^(?:(?:current |your )?(?:city|location|town|locality|district)|city \/ location|city, state|where are you (?:currently )?(?:located|based)|current city(?: \/ location)?)$/,
  },
  {
    field: 'relocate',
    re: /^(?:(?:are you )?(?:willing|open|able|comfortable) to (?:relocate|commute)(?: for this role| to .+)?|(?:can you )?commute(?: to (?:the )?office| to .+)?|relocation|willing to relocate|commute \/ relocation)$/,
  },
  {
    field: 'work_authorization',
    re: /^(?:(?:are you )?(?:legally )?(?:authorized|eligible) to work(?: in [a-z\s]+)?|work authori[sz]ation(?: status)?|legal (?:right|status) to work(?: in [a-z\s]+)?)$/,
  },
  {
    field: 'visa_sponsorship',
    re: /^(?:(?:do you |will you )?(?:now or in the future )?(?:require|need) (?:visa )?sponsorship(?: for employment)?|visa sponsorship|sponsorship(?: required)?)$/,
  },
  {
    field: 'work_mode',
    re: /^(?:work mode(?: preference)?|preferred work (?:mode|arrangement|setting)|work arrangement|remote \/ hybrid|hybrid \/ onsite)$/,
  },
  {
    field: 'current_company',
    re: /^(?:(?:current|present|most recent) (?:company|employer|organi[sz]ation)(?: name)?|company(?: name)?|employer(?: name)?|organi[sz]ation(?: name)?)$/,
  },
  {
    field: 'field_of_study',
    re: /^(?:field of study(?: \/ speciali[sz]ation)?|speciali[sz]ation \/ field of study|major|branch|stream|discipline|speciali[sz]ation|course(?: name)?)$/,
  },
  {
    field: 'highest_degree',
    re: /^(?:(?:highest )?(?:degree|education(?: level)?|qualification)|education)$/,
  },
  {
    field: 'university',
    re: /^(?:university|college|institute|institution|school|university \/ college|college \/ university|alma mater)$/,
  },
  {
    field: 'graduation_year',
    re: /^(?:(?:year of )?graduation(?: year)?|passing year|year of passing|passout year|expected graduation(?: year)?)$/,
  },
  {
    field: 'cgpa',
    re: /^(?:cgpa|gpa|percentage|aggregate|marks|grade point(?: average)?|cgpa \/ percentage|gpa \/ percentage)$/,
  },
  {
    field: 'role_title',
    re: /^(?:(?:current |present |most recent |target )?(?:job )?(?:title|role|designation|position)|(?:resume |profile |professional )?headline|current job title)$/,
  },
  {
    field: 'skills',
    re: /^(?:(?:my |your )?(?:(?:key|primary|technical|top|core|professional|it) )?skills?(?: ?set)?(?: \(.*\))?)$/,
  },
  {
    field: 'start_date',
    re: /^(?:(?:earliest )?(?:start|joining|available) date|available from|when can you start|doj|date of joining)$/,
  },
  {
    field: 'referral_source',
    re: /^(?:how did you hear about (?:us|this (?:job|role|position|opening))|source|referral source|where did you (?:hear|find) (?:about )?(?:us|this (?:job|role)))$/,
  },
  {
    field: 'achievements',
    re: /^(?:(?:key )?achievements?(?: (?:&|and) (?:certifications?|awards?|honors?))?|awards?(?: (?:&|and) honors?)?|honors?|accomplishments?|certifications?(?: (?:&|and) achievements?)?|highlights)$/,
  },
  {
    field: 'cover_letter',
    re: /^(?:cover letter|your cover letter|attach(?:ed)? cover letter)$/,
  },
  {
    field: 'summary',
    re: /^(?:(?:professional |career |short |brief |executive )?summary|about(?: you| yourself| me)?|bio|short bio|introduce yourself|profile summary)$/,
  },
];

function matchExactLabel(norm: string): KnownFieldId | null {
  if (!norm) return null;
  // Also allow simple parenthetical unit qualifiers stripped cleanly: e.g. "Expected CTC (LPA)" -> "expected ctc"
  const withoutParens = norm.replace(/\([^)]{1,24}\)/g, ' ').replace(/\s+/g, ' ').trim();
  const candidates = withoutParens && withoutParens !== norm ? [norm, withoutParens] : [norm];
  for (const cand of candidates) {
    for (const entry of EXACT_FIELD_PATTERNS) {
      if (entry.re.test(cand)) return entry.field;
    }
  }
  return null;
}

export function isSummaryLabel(rawLabel: string): boolean {
  const norm = normalizeForMatch(rawLabel);
  const hit = matchExactLabel(norm);
  return hit === 'summary' || hit === 'cover_letter';
}

export function classifyQuestion(control: QuestionControlLike): QuestionMatchResult {
  const ac = (control.autocomplete || '').toLowerCase().trim();

  // Strip leaked <option> text from <select> labels before classifying.
  const rawLabel = stripSelectOptionText(
    control.groupLabel || control.label || '',
    control.tag === 'select' ? control.options : undefined,
  );
  const cleanedLabel = cleanQuestionLabel(rawLabel);
  const placeholder = cleanQuestionLabel(control.placeholder || '');
  const primaryText = cleanedLabel || placeholder;

  const nameIdFallback = cleanQuestionLabel(
    [control.name || '', control.id || '', control.dataTestId || '']
      .filter(Boolean)
      .join(' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' '),
  );

  // Never let a human-readable question be overridden by technical name/id tokens.
  const textToInspect = primaryText || nameIdFallback;
  if (!textToInspect) {
    return ac in AUTOCOMPLETE_MAP
      ? { kind: 'field', field: AUTOCOMPLETE_MAP[ac]!, exact: true }
      : { kind: 'unknown' };
  }

  const norm = normalizeForMatch(textToInspect);
  const wordCount = norm.split(/\s+/).filter(Boolean).length;

  // 1. Always reject skill-specific experience before checking general experience.
  if (SKILL_SPECIFIC_EXP_RE.test(norm)) {
    return { kind: 'unknown' };
  }

  // 2. Check exact canonical patterns first (covers allowed yes/no like relocate/work auth/sponsorship & "What is your notice period?").
  const exactFromPrimary = matchExactLabel(norm);
  if (exactFromPrimary) {
    // A large text box called only "Experience" or "Education" asks for a description, not for "3" or a degree.
    if (control.tag === 'textarea' && /^(?:(?:work |professional )?experience|education)$/.test(norm)) {
      return { kind: 'open_text' };
    }
    return { kind: 'field', field: exactFromPrimary, exact: true };
  }

  // The browser's autocomplete hint helps with short, unclear labels. It never overrides the visible question:
  // "Manager's email" can carry autocomplete="email" too.
  if (ac in AUTOCOMPLETE_MAP && wordCount <= 5 && !OTHER_PARTY_RE.test(norm)) {
    return { kind: 'field', field: AUTOCOMPLETE_MAP[ac]!, exact: true };
  }

  // 3. Long prompts, open-ended questions, and generic yes/no questions are never matched by stray words.
  if (OPEN_TEXT_PROMPT_RE.test(norm)) {
    return { kind: 'open_text' };
  }
  if (GENERIC_YES_NO_RE.test(norm)) {
    return { kind: 'yes_no' };
  }
  if (wordCount > 9 || norm.length > 72) {
    return control.tag === 'textarea' ? { kind: 'open_text' } : { kind: 'unknown' };
  }

  // 4. If primary label was empty/generic (like "Field" or single punctuation), check placeholder / name / id.
  if (placeholder && placeholder !== primaryText) {
    const exactPlaceholder = matchExactLabel(normalizeForMatch(placeholder));
    if (exactPlaceholder) {
      return { kind: 'field', field: exactPlaceholder, exact: true };
    }
  }
  if (!cleanedLabel && nameIdFallback) {
    const exactFallback = matchExactLabel(normalizeForMatch(nameIdFallback));
    if (exactFallback) {
      return { kind: 'field', field: exactFallback, exact: true };
    }
  }

  // 5. Fallback strictly by HTML input type ONLY for unambiguous contact inputs.
  if (control.type === 'email' && !OTHER_PARTY_RE.test(norm)) {
    return { kind: 'field', field: 'email', exact: false };
  }
  if (control.type === 'tel' && !OTHER_PARTY_RE.test(norm)) {
    return { kind: 'field', field: 'phone', exact: false };
  }

  return control.tag === 'textarea' ? { kind: 'open_text' } : { kind: 'unknown' };
}
