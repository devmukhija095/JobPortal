import {
  AlertCircle,
  ArrowRight,
  Award,
  Briefcase,
  CheckCircle2,
  Download,
  FileText,
  // Globe,
  GraduationCap,
  Linkedin,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState, type ChangeEvent, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
// Temporarily commented out (Settings, Resume Variants, Projects & GitHub links disabled)
// import { Link } from 'react-router-dom';
import { api } from '../api/client';
// import { ProfileLibrarySection } from '../components/ProfileLibrarySection';
import { springs } from '../lib/motion-tokens';
import { normalizeSkillList, splitDelimitedOutsideParens } from '../lib/ui-format';
import type { CandidateProfile, ResumeReadResult /* , CandidateProject */ } from '../types';

interface ProfilePageProps {
  profile: CandidateProfile;
  onProfileUpdated: (profile: CandidateProfile) => void;
  onContinueToPlatforms: () => void;
}

type DrawerTab = 'identity' | 'address' | 'education' | 'eligibility' | 'links';

interface TagInputProps {
  label: string;
  placeholder: string;
  items: string[];
  suggestions?: string[];
  chipClass?: string;
  onChange: (next: string[]) => void;
}

function TagInput({
  label,
  placeholder,
  items,
  suggestions = [],
  chipClass = 'border-line bg-well text-ink',
  onChange,
}: TagInputProps) {
  const [draft, setDraft] = useState('');

  function addItem(raw: string) {
    const tokens = splitDelimitedOutsideParens(raw);
    if (tokens.length === 0) {
      setDraft('');
      return;
    }
    const merged = normalizeSkillList([...items, ...tokens]);
    onChange(merged);
    setDraft('');
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      addItem(draft);
    } else if (e.key === 'Backspace' && !draft && items.length > 0) {
      onChange(items.slice(0, -1));
    }
  }

  const unusedSuggestions = suggestions.filter(
    (s) => !items.some((i) => i.toLowerCase() === s.toLowerCase()),
  );

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label className="text-xs font-semibold text-ink">{label}</label>
        <span className="text-xs font-medium text-muted tabular-nums">
          {items.length} added
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-[16px] border border-line bg-well p-2.5 transition focus-within:border-pri-line focus-within:bg-white focus-within:ring-2 focus-within:ring-pri-line">
        {items.map((item) => {
          const isComplex = item.includes('(');
          return (
            <span
              key={item}
              className={`inline-flex items-center gap-1.5 rounded-[14px] border px-2.5 py-1 text-xs font-semibold ${
                isComplex
                  ? 'border-pri-line bg-peach text-link'
                  : chipClass
              }`}
            >
              <span>{item}</span>
              <button
                type="button"
                onClick={() => onChange(items.filter((x) => x !== item))}
                className="rounded text-muted transition hover:text-ink"
                aria-label={`Remove ${item}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (draft.trim()) addItem(draft);
          }}
          placeholder={items.length === 0 ? placeholder : '+ Add skill...'}
          className="min-w-[120px] flex-1 rounded-[14px] border border-dashed border-transparent bg-transparent px-2 py-1 text-xs text-ink placeholder:text-muted outline-none focus:border-line"
        />
        {draft.trim() && (
          <button
            type="button"
            onClick={() => addItem(draft)}
            className="ap-btn ap-btn-sm ap-btn-primary"
          >
            <Plus className="h-3 w-3" />
            <span>Add</span>
          </button>
        )}
      </div>

      {unusedSuggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {unusedSuggestions.slice(0, 5).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => addItem(s)}
              className="ap-btn ap-btn-sm ap-btn-secondary"
            >
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const DRAWER_TABS: Array<{ id: DrawerTab; label: string }> = [
  { id: 'identity', label: 'Identity' },
  { id: 'address', label: 'Address' },
  { id: 'education', label: 'Education' },
  { id: 'eligibility', label: 'Eligibility & EEO' },
  { id: 'links', label: 'Links & Pitch' },
];

export function ProfilePage({
  profile,
  onProfileUpdated,
  onContinueToPlatforms,
}: ProfilePageProps) {
  const [form, setForm] = useState<CandidateProfile>(() => ({
    ...profile,
    skills: normalizeSkillList(profile.skills),
  }));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [message, setMessage] = useState('');
  const [extractedSummary, setExtractedSummary] = useState<string[]>([]);
  const [keptValues, setKeptValues] = useState<NonNullable<ResumeReadResult['kept']>>([]);
  const [pleaseCheck, setPleaseCheck] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('identity');

  // Temporarily commented out (Resume Variants, Projects/GitHub & Email status disabled)
  // const [variantCount, setVariantCount] = useState(0);
  // const [projects, setProjects] = useState<CandidateProject[]>([]);
  // const [emailConnected, setEmailConnected] = useState<boolean | null>(null);

  useEffect(() => {
    setForm({
      ...profile,
      skills: normalizeSkillList(profile.skills),
    });
  }, [profile]);

  /*
  useEffect(() => {
    let active = true;
    Promise.all([
      api.resumesList().catch(() => ({ resumes: [] })),
      api.projectsList().catch(() => ({ projects: [] })),
      api.outreachGetSettings().catch(() => null),
    ]).then(([r, p, s]) => {
      if (!active) return;
      setVariantCount(r.resumes.length);
      setProjects(p.projects);
      if (s) setEmailConnected(s.settings.isConfigured);
    });
    return () => {
      active = false;
    };
  }, []);
  */

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  async function saveProfile(goNext = false) {
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const normalizedSkills = normalizeSkillList(form.skills);
      const res = await api.updateProfile({
        fullName: form.fullName,
        email: form.email,
        phone: form.phone,
        location: form.location,
        dateOfBirth: form.dateOfBirth,
        gender: form.gender,
        nationality: form.nationality,
        languagesKnown: form.languagesKnown,
        streetAddress: form.streetAddress,
        state: form.state,
        country: form.country,
        postalCode: form.postalCode,
        headline: form.headline,
        currentCompany: form.currentCompany,
        yearsExperience: Number(form.yearsExperience) || 0,
        skills: normalizedSkills,
        currentCtc: form.currentCtc,
        expectedCtc: form.expectedCtc,
        noticePeriod: form.noticePeriod,
        highestDegree: form.highestDegree,
        fieldOfStudy: form.fieldOfStudy,
        university: form.university,
        graduationYear: form.graduationYear,
        cgpaOrPercentage: form.cgpaOrPercentage,
        workAuthorization: form.workAuthorization,
        requiresSponsorship: Boolean(form.requiresSponsorship),
        willingToRelocate: Boolean(form.willingToRelocate),
        workModePreference: form.workModePreference,
        disabilityStatus: form.disabilityStatus,
        veteranStatus: form.veteranStatus,
        linkedinUrl: form.linkedinUrl,
        githubUrl: form.githubUrl,
        portfolioUrl: form.portfolioUrl,
        summary: form.summary,
        achievements: form.achievements,
        preferredRoles: form.preferredRoles,
        preferredLocations: form.preferredLocations,
      });
      onProfileUpdated(res.profile);
      setMessage('Candidate profile & application details saved.');
      if (goNext) onContinueToPlatforms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await saveProfile(false);
    setDrawerOpen(false);
  }

  /** The save route blanks every detail that is not sent, so the whole form is always sent. */
  const saveWholeForm = (changes: Partial<CandidateProfile> = {}) =>
    api.updateProfile({
      ...form,
      skills: normalizeSkillList(form.skills),
      yearsExperience: Number(form.yearsExperience) || 0,
      ...changes,
    });

  /** Reading a resume must not lose what was typed but not saved yet. */
  async function saveTypedChanges() {
    const saved: CandidateProfile = { ...profile, skills: normalizeSkillList(profile.skills) };
    const changed = (Object.keys(saved) as Array<keyof CandidateProfile>).some(
      (key) => JSON.stringify(form[key]) !== JSON.stringify(saved[key]),
    );
    if (changed) await saveWholeForm();
  }

  function showResumeResult(res: ResumeReadResult) {
    setForm({ ...res.profile, skills: normalizeSkillList(res.profile.skills) });
    onProfileUpdated(res.profile);
    const found = res.extractedFields ?? [];
    setExtractedSummary(found);
    setKeptValues(res.kept ?? []);
    setPleaseCheck(res.pleaseCheck ?? []);
    if (res.noText) {
      setMessage('');
      setError(
        'Your resume is saved, but it is a photo or scan, so there is no text to read. Type your details below, or upload the original PDF or Word file.',
      );
    } else if (found.length === 0) {
      setMessage(`"${res.profile.resumeFilename}" is saved, but no details could be read from it. Please type them below.`);
    } else {
      setMessage(`Read "${res.profile.resumeFilename}". ${found.length} details are filled in. Please look at them once.`);
    }
  }

  async function readResume(read: () => Promise<ResumeReadResult>, setBusy: (busy: boolean) => void) {
    setError('');
    setMessage('');
    setExtractedSummary([]);
    setKeptValues([]);
    setPleaseCheck([]);
    setBusy(true);
    try {
      await saveTypedChanges();
      showResumeResult(await read());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The resume could not be read');
    } finally {
      setBusy(false);
    }
  }

  const processResumeFile = (file: File) => readResume(() => api.uploadResume(file), setUploading);
  const handleAnalyzeExistingResume = () => readResume(() => api.analyzeResume(), setAnalyzing);

  async function takeFromResume(items: NonNullable<ResumeReadResult['kept']>) {
    setError('');
    try {
      const res = await saveWholeForm(
        Object.fromEntries(
          items.map((k) => [k.field, k.field === 'yearsExperience' ? Number(k.resume) : k.resume]),
        ),
      );
      onProfileUpdated(res.profile);
      setKeptValues((prev) => prev.filter((k) => !items.includes(k)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The change could not be saved');
    }
  }

  async function handleResumeUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await processResumeFile(file);
    e.target.value = '';
  }

  async function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) await processResumeFile(file);
  }

  const sectionStatus = useMemo<Record<DrawerTab, boolean>>(() => ({
    identity: Boolean(form.fullName.trim() && form.email.trim() && form.phone.trim()),
    address: Boolean(form.dateOfBirth.trim() && form.gender.trim() && form.postalCode.trim()),
    education: Boolean(form.highestDegree.trim() && form.university.trim()),
    eligibility: Boolean(form.headline.trim() || form.noticePeriod.trim() || form.workAuthorization.trim()),
    links: Boolean(form.linkedinUrl.trim() || form.githubUrl.trim() || form.preferredRoles.length > 0),
  }), [form]);

  const completedSectionCount = Object.values(sectionStatus).filter(Boolean).length;

  const readiness = useMemo(() => {
    const checks = [
      { label: 'Identity & Contact', ok: Boolean(form.fullName.trim() && form.email.trim() && form.phone.trim() && form.headline.trim()), tab: 'identity' as DrawerTab },
      { label: 'Education & Eligibility', ok: Boolean(form.highestDegree.trim() && form.university.trim()), tab: 'education' as DrawerTab },
      { label: 'Personal & Address', ok: Boolean(form.dateOfBirth.trim() && form.gender.trim() && form.postalCode.trim()), tab: 'address' as DrawerTab },
      { label: 'Skills & Target Roles', ok: form.skills.length > 0 && form.preferredRoles.length > 0, tab: 'links' as DrawerTab },
      { label: 'Resume Attached', ok: Boolean(profile.resumeFilename), tab: 'identity' as DrawerTab },
    ];
    const done = checks.filter((c) => c.ok).length;
    return { checks, percent: Math.round((done / checks.length) * 100) };
  }, [form, profile.resumeFilename]);

  const openEditor = (tab: DrawerTab) => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const firstName = form.fullName.trim().split(/\s+/)[0];
  const initials = (form.fullName.trim() || form.email || 'AP')
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (readiness.percent / 100) * ringCircumference;

  return (
    <>
      <div className="gp-animate-fade-up space-y-3.5">
        {/* Editorial Header */}
        <header className="ap-page-head">
          <div>
            <h1>{firstName ? 'What the agent knows about you' : 'Start with your resume'}</h1>
            <p>It answers only from this page. If something is missing, it asks you.</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Temporarily commented out (Settings / Email status disabled)
            {emailConnected !== null && (
              <span className={`ap-chip ${emailConnected ? 'bg-ok text-ok-ink' : 'bg-need text-need-ink'}`}>
              {emailConnected ? 'Email connected' : 'Email not connected'}
            </span>
            )}
            */}
            <button
              type="button"
              onClick={() => openEditor('identity')}
              className="ap-btn ap-btn-sm ap-btn-secondary"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Edit all details</span>
            </button>

            <button
              type="button"
              onClick={() => void saveProfile(false)}
              disabled={saving}
              className="ap-btn ap-btn-sm ap-btn-secondary"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save'}</span>
            </button>

            <button
              type="button"
              onClick={() => void saveProfile(true)}
              disabled={saving}
              className="ap-btn ap-btn-sm ap-btn-primary"
            >
              <span>Save and choose job sites</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {error && (
          <div className="rounded-[24px] bg-bad px-4 py-3 text-xs font-medium text-bad-ink ring-1 ring-bad-ink/20">
            {error}
          </div>
        )}
        {message && (
          <div className="ap-card px-5 py-3.5 text-xs font-medium text-link">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-nav" />
              <span>{message}</span>
            </div>
            {extractedSummary.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {extractedSummary.map((item) => (
                  <span
                    key={item}
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      pleaseCheck.includes(item) ? 'bg-need text-need-ink' : 'bg-peach text-link'
                    }`}
                  >
                    {pleaseCheck.includes(item) ? `${item}: please check` : `✓ ${item}`}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {keptValues.length > 0 && (
          <div className="ap-card p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink">Your resume says something different</h2>
              {keptValues.length > 1 && (
                <button
                  type="button"
                  onClick={() => void takeFromResume(keptValues)}
                  className="ap-btn ap-btn-sm ap-btn-secondary"
                >
                  Use all from resume
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">What you typed is kept. Change only what is out of date.</p>
            <ul className="mt-2 divide-y divide-line">
              {keptValues.map((k) => (
                <li key={k.field} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0 text-xs">
                    <p className="font-semibold text-ink">{k.label}</p>
                    <p className="break-words text-muted">
                      Yours: {k.yours} · Resume: {k.resume}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void takeFromResume([k])}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    Use resume
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Active Resume Strip */}
        <div className="ap-card p-4 sm:p-5">
          {!profile.resumeFilename ? (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`group flex cursor-pointer flex-col items-center justify-center rounded-[24px] border border-dashed px-6 py-9 text-center transition-all ${
                dragActive
                  ? 'border-pri-line bg-peach'
                  : 'border-line-strong bg-well hover:border-pri-line hover:bg-peach/60'
              }`}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-[24px] bg-white text-link shadow-[var(--lift)] ring-1 ring-line">
                <Upload className="h-5 w-5" />
              </div>
              <h2 className="mt-3 text-sm font-semibold text-ink">
                {uploading ? 'Reading & auto-filling your profile…' : 'Drop your resume to auto-fill everything'}
              </h2>
              <p className="mt-1 max-w-md text-xs text-nav">
                Extracts contact info, skills, education, achievements, and links automatically. PDF, DOC, DOCX, or TXT.
              </p>
              <span className="mt-3.5 inline-flex items-center gap-1.5 rounded-full bg-pri px-4 py-2 text-xs font-semibold text-on-pri">
                <Plus className="h-3.5 w-3.5" /> Choose Resume File
              </span>
              <input type="file" accept=".pdf,.doc,.docx,.txt" disabled={uploading} onChange={handleResumeUpload} className="hidden" />
            </label>
          ) : (
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-[16px] border border-line bg-well text-link shadow-2xs">
                  <FileText className="h-4 w-4" />
                  <span className="text-xs font-semibold tracking-wider">PDF</span>
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-ink">
                      {profile.resumeFilename} · Active Resume · {Math.max(1, Math.round(profile.resumeSize / 1024))} KB
                    </span>
                    {/* Temporarily commented out (Resume Variants disabled)
                    <Link
                      to="/settings?tab=resumes"
                      className="rounded-full bg-peach px-2.5 py-0.5 text-xs font-semibold text-link hover:bg-peach"
                    >
                      {variantCount > 0 ? `${variantCount} role-tailored variant${variantCount === 1 ? '' : 's'}` : 'Manage variants'}
                    </Link>
                    */}
                  </div>
                  <p className="mt-0.5 text-xs text-nav tabular-nums">
                    Parsed highlights: {form.skills.length} skills · {form.preferredRoles.length} target role(s)
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <a
                  href={api.downloadResumeUrl()}
                  target="_blank"
                  rel="noreferrer"
                  className="ap-btn ap-btn-sm ap-btn-secondary"
                >
                  <Download className="h-3.5 w-3.5" /> View
                </a>
                <button
                  type="button"
                  disabled={analyzing || uploading}
                  onClick={handleAnalyzeExistingResume}
                  className="ap-btn ap-btn-sm ap-btn-secondary"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                  {analyzing ? 'Analyzing…' : 'Re-analyze'}
                </button>
                <label className="ap-btn ap-btn-sm ap-btn-secondary cursor-pointer">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploading ? 'Uploading…' : 'Replace'}</span>
                  <input type="file" accept=".pdf,.doc,.docx,.txt" disabled={uploading} onChange={handleResumeUpload} className="hidden" />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Balanced 2-Column Layout */}
        <div className="grid gap-5 xl:grid-cols-12">
          {/* Executive Cobalt Candidate Credential Card (5 cols) */}
          <div className="ap-card flex flex-col justify-between p-6 xl:col-span-5">
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <span className="ap-avatar font-semibold" aria-hidden="true">{initials}</span>
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-semibold tracking-tight">
                      {form.fullName.trim() || 'Your Name'}
                    </h2>
                    <p className="truncate text-xs text-muted">
                      {form.headline.trim() || 'Add your target role headline'}
                    </p>
                  </div>
                </div>
                <span className="ap-chip tabular-nums">
                  {form.yearsExperience || 0} yrs
                </span>
              </div>

              {/* Glass Readiness Module with Circular SVG Ring */}
              <div className="flex items-center gap-4 rounded-[18px] bg-white/60 p-4">
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
                  <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                    <circle cx="32" cy="32" r={ringRadius} fill="none" stroke="var(--color-track)" strokeWidth="5" />
                    <circle
                      cx="32"
                      cy="32"
                      r={ringRadius}
                      fill="none"
                      stroke="var(--color-sky)"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      className="transition-all duration-500"
                    />
                  </svg>
                  <span className="absolute text-sm font-semibold tabular-nums">
                    {readiness.percent}%
                  </span>
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  {readiness.checks.map((c) => (
                    <button
                      key={c.label}
                      type="button"
                      onClick={() => openEditor(c.tab)}
                      className={`flex w-full items-center justify-between gap-2 rounded-[14px] px-2.5 py-1.5 text-left text-xs transition ${
                        c.ok ? 'hover:bg-white/70' : 'bg-white/85 hover:bg-white'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {c.ok ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-ok-dot" />
                        ) : (
                          <AlertCircle className="h-4 w-4 shrink-0 text-link" />
                        )}
                        <span className={`truncate ${c.ok ? '' : 'font-semibold'}`}>
                          {c.label}
                        </span>
                      </span>
                      <span className={`shrink-0 text-xs font-semibold ${c.ok ? 'text-muted' : 'text-link'}`}>
                        {c.ok ? 'Done' : 'Add'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Clean Full-Readable Details (No Truncation Cutoffs) */}
              <div className="grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <div className="text-xs font-semibold text-muted">Location</div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-muted" />
                    <span>
                      {[form.location, form.state].filter(Boolean).join(', ') || 'Not set'}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-xs font-semibold text-muted">Notice Period</div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <Briefcase className="h-3.5 w-3.5 shrink-0 text-muted" />
                    <span>{form.noticePeriod.trim() || 'Open / Immediate'}</span>
                  </div>
                </div>
                {(form.highestDegree || form.university) && (
                  <div className="sm:col-span-2">
                    <div className="text-xs font-semibold text-muted">Education</div>
                    <div className="mt-0.5 flex items-start gap-1.5 leading-snug">
                      <GraduationCap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
                      <span>{[form.highestDegree, form.university].filter(Boolean).join(', ')}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Temporarily commented out (Portfolio Projects & GitHub outreach links disabled)
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-muted">
                  <span>Portfolio Projects</span>
                  <Link to="/settings?tab=resumes" className="text-muted normal-case hover:underline">
                    {projects.length} linked
                  </Link>
                </div>
                {projects.length > 0 ? (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                    {projects.slice(0, 3).map((proj) => (
                      <a
                        key={proj.id}
                        href={proj.url}
                        target="_blank"
                        rel="noreferrer"
                        className="ap-btn ap-btn-sm ap-btn-secondary"
                      >
                        {proj.name}
                      </a>
                    ))}
                  </div>
                ) : (
                  <Link
                    to="/settings?tab=resumes"
                    className="block rounded-[14px] border border-dashed border-line-strong px-3 py-2 text-xs text-muted hover:bg-white"
                  >
                    + Link portfolio projects to auto-mention in outreach emails
                  </Link>
                )}
              </div>
              */}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4 text-xs">
              {form.linkedinUrl && (
                <a
                  href={form.linkedinUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="ap-btn ap-btn-sm ap-btn-secondary"
                >
                  <Linkedin className="h-3.5 w-3.5" /> LinkedIn
                </a>
              )}
              {/* Temporarily commented out (GitHub link disabled)
              {form.githubUrl && (
                <a
                  href={form.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="ap-btn ap-btn-sm ap-btn-secondary"
                >
                  <Globe className="h-3.5 w-3.5" /> GitHub
                </a>
              )}
              */}
              {form.achievements.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-soft px-3 py-1 font-medium text-muted">
                  <Award className="h-3.5 w-3.5" /> {form.achievements.length} award(s)
                </span>
              )}
            </div>
          </div>

          {/* Right Quick Essentials Card (7 cols) */}
          <div className="ap-card flex flex-col justify-between space-y-5 p-6 xl:col-span-7">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-peach text-link">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-sm font-semibold tracking-tight text-ink">
                    Quick Essentials
                  </h2>
                </div>
                <span className="text-xs font-medium text-muted">
                  Auto-synced to job forms
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Full Name</label>
                  <input
                    type="text"
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    placeholder="e.g. Alex Rivera"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Application Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="you@example.com"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Phone / Mobile</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+91 98765 43210"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Target City</label>
                  <input
                    type="text"
                    value={form.location}
                    onChange={(e) => setForm({ ...form, location: e.target.value })}
                    placeholder="Bengaluru / Remote"
                    className="ap-field"
                  />
                </div>
              </div>

              <TagInput
                label="Core Skills (Parsed from Resume)"
                placeholder="Type a skill & press Enter..."
                items={form.skills}
                suggestions={['React', 'TypeScript', 'Node.js', 'Python', 'AWS']}
                onChange={(skills) => setForm({ ...form, skills })}
              />
            </div>

            {/* Unified ATS Section Completion Cards */}
            <div className="border-t border-line pt-4">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-nav">ATS Section Completion</span>
                <span className="text-xs font-medium text-muted tabular-nums">
                  {completedSectionCount} of {DRAWER_TABS.length} complete
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {DRAWER_TABS.map((tab) => {
                  const ok = sectionStatus[tab.id];
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => openEditor(tab.id)}
                      className={`ap-press inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition ${
                        ok
                          ? 'bg-ok text-ok-ink ring-transparent hover:bg-peach'
                          : 'bg-peach text-link ring-pri-line hover:bg-peach'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-semibold">{ok ? '✓' : '!'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Temporarily commented out (Resume Variants & Projects / GitHub Links disabled)
      <ProfileLibrarySection />
      */}

      {/* Slide-Over Full Profile Editor Drawer */}
      <div
        className={`fixed inset-0 z-50 transition-opacity duration-300 ${
          drawerOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-hidden={!drawerOpen}
      >
        <div onClick={() => setDrawerOpen(false)} className="absolute inset-0 ap-veil backdrop-blur-xs" />

        <motion.aside
          initial={false}
          animate={{ x: drawerOpen ? 0 : '100%' }}
          transition={springs.gentle}
          className="fixed inset-y-0 right-0 flex w-full max-w-2xl flex-col ap-sheet !rounded-none sm:!rounded-l-[24px]"
        >
          <div className="flex items-center justify-between px-6 pb-3 pt-5">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-ink">Complete Application Details</h2>
              <p className="text-xs text-nav">
                Pre-fills personal info, address, education, EEO disclosures, and custom links.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close profile details drawer"
              className="ap-press flex h-8 w-8 items-center justify-center rounded-full bg-well text-nav hover:bg-soft"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1 px-6 pb-4">
            {DRAWER_TABS.map((t) => {
              const active = drawerTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDrawerTab(t.id)}
                  className={`ap-press relative rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                    active ? 'text-on-pri' : 'bg-well text-nav hover:bg-soft'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="ap-profile-drawer-tab"
                      transition={springs.snappy}
                      className="absolute inset-0 rounded-full bg-pri shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleSubmit} className="ap-scroll flex-1 overflow-y-auto px-6 pb-8">
            <div className={drawerTab === 'identity' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Full Name *</label>
                <input type="text" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Application Email *</label>
                <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Phone / Mobile *</label>
                <input type="tel" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Date of Birth (DOB)</label>
                <input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Gender</label>
                <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} className="ap-field">
                  <option value="">Select gender...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Nationality / Citizenship</label>
                <input type="text" value={form.nationality} onChange={(e) => setForm({ ...form, nationality: e.target.value })} placeholder="e.g. Indian" className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-nav">Languages Known</label>
                <input type="text" value={form.languagesKnown} onChange={(e) => setForm({ ...form, languagesKnown: e.target.value })} placeholder="e.g. English, Hindi" className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'address' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-nav">Street Address / Locality</label>
                <input type="text" value={form.streetAddress} onChange={(e) => setForm({ ...form, streetAddress: e.target.value })} placeholder="e.g. 42 Indiranagar" className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Current City</label>
                <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">State / Province</label>
                <input type="text" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Country</label>
                <input type="text" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">PIN / Postal / ZIP Code</label>
                <input type="text" value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'education' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Highest Degree / Qualification</label>
                <input type="text" value={form.highestDegree} onChange={(e) => setForm({ ...form, highestDegree: e.target.value })} placeholder="e.g. B.Tech / B.E." className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Field of Study / Branch</label>
                <input type="text" value={form.fieldOfStudy} onChange={(e) => setForm({ ...form, fieldOfStudy: e.target.value })} placeholder="e.g. Computer Science" className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-nav">University / College Name</label>
                <input type="text" value={form.university} onChange={(e) => setForm({ ...form, university: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Graduation Year</label>
                <input type="text" value={form.graduationYear} onChange={(e) => setForm({ ...form, graduationYear: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">CGPA / Percentage</label>
                <input type="text" value={form.cgpaOrPercentage} onChange={(e) => setForm({ ...form, cgpaOrPercentage: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'eligibility' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Headline / Current Role</label>
                <input type="text" value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Current / Last Company</label>
                <input type="text" value={form.currentCompany} onChange={(e) => setForm({ ...form, currentCompany: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Years of Experience</label>
                <input type="number" min={0} max={60} step="0.5" value={form.yearsExperience} onChange={(e) => setForm({ ...form, yearsExperience: Number(e.target.value) || 0 })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Notice Period</label>
                <input type="text" value={form.noticePeriod} onChange={(e) => setForm({ ...form, noticePeriod: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Current CTC</label>
                <input type="text" value={form.currentCtc} onChange={(e) => setForm({ ...form, currentCtc: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Expected CTC</label>
                <input type="text" value={form.expectedCtc} onChange={(e) => setForm({ ...form, expectedCtc: e.target.value })} className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-nav">Work Authorization</label>
                <input type="text" value={form.workAuthorization} onChange={(e) => setForm({ ...form, workAuthorization: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Work Mode</label>
                <select value={form.workModePreference} onChange={(e) => setForm({ ...form, workModePreference: e.target.value })} className="ap-field">
                  <option value="">Any / Flexible</option>
                  <option value="Hybrid">Hybrid</option>
                  <option value="Remote">Remote</option>
                  <option value="On-site">On-site</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Requires Sponsorship?</label>
                <select value={form.requiresSponsorship ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, requiresSponsorship: e.target.value === 'yes' })} className="ap-field">
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Willing to Relocate?</label>
                <select value={form.willingToRelocate ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, willingToRelocate: e.target.value === 'yes' })} className="ap-field">
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Disability Disclosure (EEO)</label>
                <select value={form.disabilityStatus} onChange={(e) => setForm({ ...form, disabilityStatus: e.target.value })} className="ap-field">
                  <option value="">Prefer not to say</option>
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Veteran Status (EEO)</label>
                <select value={form.veteranStatus} onChange={(e) => setForm({ ...form, veteranStatus: e.target.value })} className="ap-field">
                  <option value="">Prefer not to say</option>
                  <option value="Not a protected veteran">Not a protected veteran</option>
                  <option value="Protected veteran">Protected veteran</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
            </div>

            <div className={drawerTab === 'links' ? 'space-y-4' : 'hidden'}>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-nav">LinkedIn</label>
                  <input type="url" value={form.linkedinUrl} onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })} className="ap-field" />
                </div>
                {/* Temporarily commented out (GitHub link disabled)
                <div>
                  <label className="mb-1 block text-xs font-medium text-nav">GitHub</label>
                  <input type="url" value={form.githubUrl} onChange={(e) => setForm({ ...form, githubUrl: e.target.value })} className="ap-field" />
                </div>
                */}
                <div>
                  <label className="mb-1 block text-xs font-medium text-nav">Portfolio</label>
                  <input type="url" value={form.portfolioUrl} onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })} className="ap-field" />
                </div>
              </div>

              <TagInput
                label="Target Job Titles"
                placeholder="e.g. Frontend Engineer"
                items={form.preferredRoles}
                chipClass="border-pri-line bg-ok text-ok-ink"
                suggestions={['Full Stack Engineer', 'Frontend Developer', 'Software Engineer']}
                onChange={(preferredRoles) => setForm({ ...form, preferredRoles })}
              />

              <TagInput
                label="Preferred Locations"
                placeholder="e.g. Bengaluru, Remote"
                items={form.preferredLocations}
                chipClass="border-pri-line bg-peach text-link"
                suggestions={['Bengaluru', 'Remote', 'Pune', 'Hyderabad']}
                onChange={(preferredLocations) => setForm({ ...form, preferredLocations })}
              />

              <TagInput
                label="Achievements, Awards & Certifications"
                placeholder="e.g. Hackathon Finalist, AWS Certified..."
                items={form.achievements}
                chipClass="border-pri-line bg-peach text-link"
                suggestions={['Winner — College Tech Hackathon', 'Solved 300+ DSA problems', 'AWS Certified Cloud Practitioner']}
                onChange={(achievements) => setForm({ ...form, achievements })}
              />

              <div>
                <label className="mb-1 block text-xs font-medium text-nav">Cover Note / Recruiter Pitch</label>
                <textarea rows={4} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className="mt-8 flex items-center justify-end gap-2.5 pt-4">
              <button type="button" onClick={() => setDrawerOpen(false)} className="ap-btn ap-btn-sm ap-btn-secondary">
                Done
              </button>
              <button type="submit" disabled={saving} className="ap-btn ap-btn-sm ap-btn-primary">
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </motion.aside>
      </div>
    </>
  );
}
