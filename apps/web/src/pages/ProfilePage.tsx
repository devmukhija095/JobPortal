import {
  AlertCircle,
  ArrowRight,
  Award,
  Briefcase,
  CheckCircle2,
  Download,
  FileText,
  Globe,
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
import {
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { springs } from '../lib/motion-tokens';
import { normalizeSkillList, splitDelimitedOutsideParens } from '../lib/ui-format';
import type { CandidateProfile, CandidateProject } from '../types';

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
  chipClass = 'border-[#E1E1EF] bg-[#FAF8FF] text-[#1A1B21]',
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
        <label className="text-xs font-semibold text-[#1A1B21]">{label}</label>
        <span className="text-[11px] font-medium text-[#757682] tabular-nums">
          {items.length} added
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] p-2.5 transition focus-within:border-[#00236F] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#00236F]/10">
        {items.map((item) => {
          const isComplex = item.includes('(');
          return (
            <span
              key={item}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                isComplex
                  ? 'border-[#00236F]/30 bg-[#EFF0FF] text-[#00236F]'
                  : chipClass
              }`}
            >
              <span>{item}</span>
              <button
                type="button"
                onClick={() => onChange(items.filter((x) => x !== item))}
                className="rounded text-[#757682] transition hover:text-[#1A1B21]"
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
          className="min-w-[120px] flex-1 rounded-lg border border-dashed border-transparent bg-transparent px-2 py-1 text-xs text-[#1A1B21] placeholder:text-[#757682] outline-none focus:border-[#E1E1EF]"
        />
        {draft.trim() && (
          <button
            type="button"
            onClick={() => addItem(draft)}
            className="inline-flex items-center gap-1 rounded-lg bg-[#00236F] px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-[#1E3A8A]"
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
              className="rounded-full border border-[#E1E1EF] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#444651] transition hover:border-[#00236F]/30 hover:bg-[#EFF0FF] hover:text-[#00236F]"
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
  const [error, setError] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('identity');

  const [variantCount, setVariantCount] = useState(0);
  const [projects, setProjects] = useState<CandidateProject[]>([]);
  const [emailConnected, setEmailConnected] = useState<boolean | null>(null);

  useEffect(() => {
    setForm({
      ...profile,
      skills: normalizeSkillList(profile.skills),
    });
  }, [profile]);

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

  async function processResumeFile(file: File) {
    setError('');
    setMessage('');
    setExtractedSummary([]);
    setUploading(true);
    try {
      const res = await api.uploadResume(file);
      setForm({ ...res.profile, skills: normalizeSkillList(res.profile.skills) });
      onProfileUpdated(res.profile);
      const count = res.extractedFields?.length ?? 0;
      if (count > 0 && res.extractedFields) {
        setExtractedSummary(res.extractedFields);
        setMessage(
          `Uploaded "${res.profile.resumeFilename}" and auto-filled ${count} profile section(s)${
            res.usedAiProvider ? ` using ${res.usedAiProvider}` : ''
          }.`,
        );
      } else {
        setMessage(`Resume "${res.profile.resumeFilename}" uploaded.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resume upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleAnalyzeExistingResume() {
    setError('');
    setMessage('');
    setExtractedSummary([]);
    setAnalyzing(true);
    try {
      const res = await api.analyzeResume();
      setForm({ ...res.profile, skills: normalizeSkillList(res.profile.skills) });
      onProfileUpdated(res.profile);
      const count = res.extractedFields?.length ?? 0;
      if (count > 0 && res.extractedFields) {
        setExtractedSummary(res.extractedFields);
        setMessage(`Re-analyzed "${res.profile.resumeFilename}" and populated ${count} profile field(s).`);
      } else {
        setMessage(`No additional structured fields could be read from "${res.profile.resumeFilename}".`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resume analysis failed');
    } finally {
      setAnalyzing(false);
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
      <div className="gp-animate-fade-up mx-auto max-w-[1380px] space-y-4 px-4 py-5 sm:px-6">
        {/* Editorial Header */}
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-[#1A1B21]">
                Candidate Identity &amp; Vault
              </h1>
              {emailConnected !== null && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${
                    emailConnected
                      ? 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20'
                      : 'bg-[#FFEDE6] text-[#95491C] ring-[#95491C]/20'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${emailConnected ? 'bg-[#006C4A]' : 'bg-[#95491C]'}`} />
                  {emailConnected ? 'Email: Connected' : 'Email: Setup needed'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#444651] sm:text-sm">
              {firstName ? `Ready to apply, ${firstName}` : 'Start with your resume'} · Drop your resume once to auto-fill all 14 verified portals.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openEditor('identity')}
              className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-4 py-2 text-xs font-semibold text-[#1A1B21] shadow-2xs hover:bg-[#F4F3FA]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Edit All Details</span>
            </button>

            <button
              type="button"
              onClick={() => void saveProfile(false)}
              disabled={saving}
              className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-4 py-2 text-xs font-semibold text-[#1A1B21] shadow-2xs hover:bg-[#F4F3FA] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Draft'}</span>
            </button>

            <button
              type="button"
              onClick={() => void saveProfile(true)}
              disabled={saving}
              className="ap-press inline-flex items-center gap-2 rounded-full bg-[#00236F] px-5 py-2 text-xs font-bold text-white shadow-[0_8px_20px_-6px_rgba(0,35,111,0.48)] hover:bg-[#1E3A8A] disabled:opacity-60"
            >
              <span>Save &amp; Choose Platform</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-2xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 ring-1 ring-rose-200">
            {error}
          </div>
        )}
        {message && (
          <div className="ap-card px-5 py-3.5 text-xs font-medium text-[#00236F]">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-[#00236F]" />
              <span>{message}</span>
            </div>
            {extractedSummary.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {extractedSummary.map((item) => (
                  <span key={item} className="rounded-full bg-[#EFF0FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#00236F]">
                    ✓ {item}
                  </span>
                ))}
              </div>
            )}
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
              className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-9 text-center transition-all ${
                dragActive
                  ? 'border-[#00236F] bg-[#EFF0FF]'
                  : 'border-[#C5C5D3] bg-[#FAF8FF] hover:border-[#00236F]/40 hover:bg-[#EFF0FF]/60'
              }`}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-[#00236F] shadow-sm ring-1 ring-[#E1E1EF]">
                <Upload className="h-5 w-5" />
              </div>
              <h2 className="mt-3 text-sm font-bold text-[#1A1B21]">
                {uploading ? 'Reading & auto-filling your profile…' : 'Drop your resume to auto-fill everything'}
              </h2>
              <p className="mt-1 max-w-md text-xs text-[#444651]">
                Extracts contact info, skills, education, achievements, and links automatically. PDF, DOC, DOCX, or TXT.
              </p>
              <span className="mt-3.5 inline-flex items-center gap-1.5 rounded-full bg-[#00236F] px-4 py-2 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" /> Choose Resume File
              </span>
              <input type="file" accept=".pdf,.doc,.docx,.txt" disabled={uploading} onChange={handleResumeUpload} className="hidden" />
            </label>
          ) : (
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border border-[#E1E1EF] bg-[#FAF8FF] text-[#00236F] shadow-2xs">
                  <FileText className="h-4 w-4" />
                  <span className="text-[8px] font-bold tracking-wider">PDF</span>
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-bold text-[#1A1B21]">
                      {profile.resumeFilename} · Active Resume · {Math.max(1, Math.round(profile.resumeSize / 1024))} KB
                    </span>
                    <Link
                      to="/settings?tab=resumes"
                      className="rounded-full bg-[#EFF0FF] px-2.5 py-0.5 text-[10px] font-bold text-[#00236F] hover:bg-[#DFE3FF]"
                    >
                      {variantCount > 0 ? `${variantCount} role-tailored variant${variantCount === 1 ? '' : 's'}` : 'Manage variants'}
                    </Link>
                  </div>
                  <p className="mt-0.5 text-xs text-[#444651] tabular-nums">
                    Parsed highlights: {form.skills.length} skills · {projects.length} projects · {form.preferredRoles.length} target role(s)
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <a
                  href={api.downloadResumeUrl()}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1A1B21] hover:bg-[#F4F3FA]"
                >
                  <Download className="h-3.5 w-3.5" /> View
                </a>
                <button
                  type="button"
                  disabled={analyzing || uploading}
                  onClick={handleAnalyzeExistingResume}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E1E1EF] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#00236F] hover:bg-[#EFF0FF] disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                  {analyzing ? 'Analyzing…' : 'Re-analyze'}
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#00236F]/25 bg-[#EFF0FF] px-3.5 py-1.5 text-xs font-bold text-[#00236F] hover:bg-[#E1E4FF]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploading ? 'Uploading…' : 'Replace'}</span>
                  <input type="file" accept=".pdf,.doc,.docx,.txt" disabled={uploading} onChange={handleResumeUpload} className="hidden" />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Balanced 2-Column Layout */}
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Executive Cobalt Candidate Credential Card (5 cols) */}
          <div className="ap-identity-mesh flex flex-col justify-between overflow-hidden rounded-2xl p-6 text-white shadow-[0_20px_44px_-16px_rgba(0,35,111,0.5)] lg:col-span-5">
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-white/14 text-lg font-bold tracking-tight ring-1 ring-white/25 backdrop-blur-xs">
                    {initials}
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate text-xl font-bold tracking-tight text-white">
                      {form.fullName.trim() || 'Your Name'}
                    </h2>
                    <p className="truncate text-xs text-blue-100/85">
                      {form.headline.trim() || 'Add your target role headline'}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold tabular-nums ring-1 ring-white/15">
                  {form.yearsExperience || 0} yrs
                </span>
              </div>

              {/* Glass Readiness Module with Circular SVG Ring */}
              <div className="flex items-center gap-4 rounded-2xl border border-white/12 bg-white/8 p-4 backdrop-blur-xs">
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
                  <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                    <circle cx="32" cy="32" r={ringRadius} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="5" />
                    <circle
                      cx="32"
                      cy="32"
                      r={ringRadius}
                      fill="none"
                      stroke="#68DBA9"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      className="transition-all duration-500"
                    />
                  </svg>
                  <span className="absolute text-sm font-bold text-white tabular-nums">
                    {readiness.percent}%
                  </span>
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  {readiness.checks.map((c) => (
                    <button
                      key={c.label}
                      type="button"
                      onClick={() => openEditor(c.tab)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-0.5 text-left text-[11px] transition ${
                        c.ok ? 'hover:bg-white/8' : 'bg-white/10 ring-1 ring-amber-300/35 hover:bg-white/15'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {c.ok ? (
                          <CheckCircle2 className="h-3 w-3 shrink-0 text-[#68DBA9]" />
                        ) : (
                          <AlertCircle className="h-3 w-3 shrink-0 text-amber-300" />
                        )}
                        <span className={`truncate ${c.ok ? 'text-white' : 'font-semibold text-amber-100'}`}>
                          {c.label}
                        </span>
                      </span>
                      <span className={`shrink-0 text-[10px] font-bold ${c.ok ? 'text-[#68DBA9]' : 'rounded bg-[#FFEDE6] px-1.5 py-0.5 text-[#552000]'}`}>
                        {c.ok ? 'Complete' : 'Action'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Clean Full-Readable Details (No Truncation Cutoffs) */}
              <div className="grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-200/70">Location</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-white">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[#85b2f9]" />
                    <span>
                      {[form.location, form.state].filter(Boolean).join(', ') || 'Not set'}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-200/70">Notice Period</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-white">
                    <Briefcase className="h-3.5 w-3.5 shrink-0 text-[#85b2f9]" />
                    <span>{form.noticePeriod.trim() || 'Open / Immediate'}</span>
                  </div>
                </div>
                {(form.highestDegree || form.university) && (
                  <div className="sm:col-span-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-200/70">Education</div>
                    <div className="mt-0.5 flex items-start gap-1.5 leading-snug text-white">
                      <GraduationCap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#85b2f9]" />
                      <span>{[form.highestDegree, form.university].filter(Boolean).join(', ')}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Portfolio Projects Strip */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-blue-200/70">
                  <span>Portfolio Projects</span>
                  <Link to="/settings?tab=resumes" className="text-blue-100 normal-case hover:underline">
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
                        className="truncate rounded-lg border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/14"
                      >
                        • {proj.name}
                      </a>
                    ))}
                  </div>
                ) : (
                  <Link
                    to="/settings?tab=resumes"
                    className="block rounded-lg border border-dashed border-white/25 px-3 py-2 text-[11px] text-blue-100/85 hover:bg-white/8"
                  >
                    + Link portfolio projects to auto-mention in outreach emails
                  </Link>
                )}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-white/15 pt-4 text-xs">
              {form.linkedinUrl && (
                <a
                  href={form.linkedinUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 font-medium text-white hover:bg-white/20"
                >
                  <Linkedin className="h-3.5 w-3.5" /> LinkedIn
                </a>
              )}
              {form.githubUrl && (
                <a
                  href={form.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 font-medium text-white hover:bg-white/20"
                >
                  <Globe className="h-3.5 w-3.5" /> GitHub
                </a>
              )}
              {form.achievements.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-300/15 px-3 py-1 font-medium text-amber-200">
                  <Award className="h-3.5 w-3.5" /> {form.achievements.length} award(s)
                </span>
              )}
            </div>
          </div>

          {/* Right Quick Essentials Card (7 cols) */}
          <div className="ap-card flex flex-col justify-between space-y-5 p-6 lg:col-span-7">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EFF0FF] text-[#00236F]">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-sm font-bold tracking-tight text-[#1A1B21]">
                    Quick Essentials
                  </h2>
                </div>
                <span className="text-[11px] font-medium text-[#757682]">
                  Auto-synced to job forms
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">Full Name</label>
                  <input
                    type="text"
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    placeholder="e.g. Alex Rivera"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">Application Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="you@example.com"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">Phone / Mobile</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+91 98765 43210"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1A1B21]">Target City</label>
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
            <div className="border-t border-[#E1E1EF]/80 pt-4">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#444651]">ATS Section Completion</span>
                <span className="text-[11px] font-medium text-[#757682] tabular-nums">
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
                          ? 'bg-[#E6FAF1] text-[#006C4A] ring-[#006C4A]/20 hover:bg-[#d4f7e7]'
                          : 'bg-[#FFEDE6] text-[#95491C] ring-[#95491C]/25 hover:bg-[#ffe1d6]'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-bold">{ok ? '✓' : '!'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Slide-Over Full Profile Editor Drawer */}
      <div
        className={`fixed inset-0 z-50 transition-opacity duration-300 ${
          drawerOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-hidden={!drawerOpen}
      >
        <div onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-[#1A1B21]/25 backdrop-blur-xs" />

        <motion.aside
          initial={false}
          animate={{ x: drawerOpen ? 0 : '100%' }}
          transition={springs.gentle}
          className="fixed inset-y-0 right-0 flex w-full max-w-2xl flex-col border-l border-[#E1E1EF] bg-white shadow-2xl"
        >
          <div className="flex items-center justify-between px-6 pb-3 pt-5">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-[#1A1B21]">Complete Application Details</h2>
              <p className="text-xs text-[#444651]">
                Pre-fills personal info, address, education, EEO disclosures, and custom links.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close profile details drawer"
              className="ap-press flex h-8 w-8 items-center justify-center rounded-full bg-[#F4F3FA] text-[#444651] hover:bg-[#E9E7EF]"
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
                    active ? 'text-white' : 'bg-[#F4F3FA] text-[#444651] hover:bg-[#E9E7EF]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="ap-profile-drawer-tab"
                      transition={springs.snappy}
                      className="absolute inset-0 rounded-full bg-[#00236F] shadow-xs"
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
                <label className="mb-1 block text-xs font-medium text-[#444651]">Full Name *</label>
                <input type="text" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Application Email *</label>
                <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Phone / Mobile *</label>
                <input type="tel" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Date of Birth (DOB)</label>
                <input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Gender</label>
                <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} className="ap-field">
                  <option value="">Select gender...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Nationality / Citizenship</label>
                <input type="text" value={form.nationality} onChange={(e) => setForm({ ...form, nationality: e.target.value })} placeholder="e.g. Indian" className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#444651]">Languages Known</label>
                <input type="text" value={form.languagesKnown} onChange={(e) => setForm({ ...form, languagesKnown: e.target.value })} placeholder="e.g. English, Hindi" className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'address' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#444651]">Street Address / Locality</label>
                <input type="text" value={form.streetAddress} onChange={(e) => setForm({ ...form, streetAddress: e.target.value })} placeholder="e.g. 42 Indiranagar" className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Current City</label>
                <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">State / Province</label>
                <input type="text" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Country</label>
                <input type="text" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">PIN / Postal / ZIP Code</label>
                <input type="text" value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'education' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Highest Degree / Qualification</label>
                <input type="text" value={form.highestDegree} onChange={(e) => setForm({ ...form, highestDegree: e.target.value })} placeholder="e.g. B.Tech / B.E." className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Field of Study / Branch</label>
                <input type="text" value={form.fieldOfStudy} onChange={(e) => setForm({ ...form, fieldOfStudy: e.target.value })} placeholder="e.g. Computer Science" className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#444651]">University / College Name</label>
                <input type="text" value={form.university} onChange={(e) => setForm({ ...form, university: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Graduation Year</label>
                <input type="text" value={form.graduationYear} onChange={(e) => setForm({ ...form, graduationYear: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">CGPA / Percentage</label>
                <input type="text" value={form.cgpaOrPercentage} onChange={(e) => setForm({ ...form, cgpaOrPercentage: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'eligibility' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Headline / Current Role</label>
                <input type="text" value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Current / Last Company</label>
                <input type="text" value={form.currentCompany} onChange={(e) => setForm({ ...form, currentCompany: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Years of Experience</label>
                <input type="number" min={0} max={60} step="0.5" value={form.yearsExperience} onChange={(e) => setForm({ ...form, yearsExperience: Number(e.target.value) || 0 })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Notice Period</label>
                <input type="text" value={form.noticePeriod} onChange={(e) => setForm({ ...form, noticePeriod: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Current CTC</label>
                <input type="text" value={form.currentCtc} onChange={(e) => setForm({ ...form, currentCtc: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Expected CTC</label>
                <input type="text" value={form.expectedCtc} onChange={(e) => setForm({ ...form, expectedCtc: e.target.value })} className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#444651]">Work Authorization</label>
                <input type="text" value={form.workAuthorization} onChange={(e) => setForm({ ...form, workAuthorization: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Work Mode</label>
                <select value={form.workModePreference} onChange={(e) => setForm({ ...form, workModePreference: e.target.value })} className="ap-field">
                  <option value="">Any / Flexible</option>
                  <option value="Hybrid">Hybrid</option>
                  <option value="Remote">Remote</option>
                  <option value="On-site">On-site</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Requires Sponsorship?</label>
                <select value={form.requiresSponsorship ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, requiresSponsorship: e.target.value === 'yes' })} className="ap-field">
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Willing to Relocate?</label>
                <select value={form.willingToRelocate ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, willingToRelocate: e.target.value === 'yes' })} className="ap-field">
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Disability Disclosure (EEO)</label>
                <select value={form.disabilityStatus} onChange={(e) => setForm({ ...form, disabilityStatus: e.target.value })} className="ap-field">
                  <option value="">Prefer not to say</option>
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Veteran Status (EEO)</label>
                <select value={form.veteranStatus} onChange={(e) => setForm({ ...form, veteranStatus: e.target.value })} className="ap-field">
                  <option value="">Prefer not to say</option>
                  <option value="Not a protected veteran">Not a protected veteran</option>
                  <option value="Protected veteran">Protected veteran</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
            </div>

            <div className={drawerTab === 'links' ? 'space-y-4' : 'hidden'}>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444651]">LinkedIn</label>
                  <input type="url" value={form.linkedinUrl} onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })} className="ap-field" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444651]">GitHub</label>
                  <input type="url" value={form.githubUrl} onChange={(e) => setForm({ ...form, githubUrl: e.target.value })} className="ap-field" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444651]">Portfolio</label>
                  <input type="url" value={form.portfolioUrl} onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })} className="ap-field" />
                </div>
              </div>

              <TagInput
                label="Target Job Titles"
                placeholder="e.g. Frontend Engineer"
                items={form.preferredRoles}
                chipClass="border-[#006C4A]/20 bg-[#E6FAF1] text-[#006C4A]"
                suggestions={['Full Stack Engineer', 'Frontend Developer', 'Software Engineer']}
                onChange={(preferredRoles) => setForm({ ...form, preferredRoles })}
              />

              <TagInput
                label="Preferred Locations"
                placeholder="e.g. Bengaluru, Remote"
                items={form.preferredLocations}
                chipClass="border-[#00236F]/20 bg-[#EFF0FF] text-[#00236F]"
                suggestions={['Bengaluru', 'Remote', 'Pune', 'Hyderabad']}
                onChange={(preferredLocations) => setForm({ ...form, preferredLocations })}
              />

              <TagInput
                label="Achievements, Awards & Certifications"
                placeholder="e.g. Hackathon Finalist, AWS Certified..."
                items={form.achievements}
                chipClass="border-[#95491C]/20 bg-[#FFEDE6] text-[#95491C]"
                suggestions={['Winner — College Tech Hackathon', 'Solved 300+ DSA problems', 'AWS Certified Cloud Practitioner']}
                onChange={(achievements) => setForm({ ...form, achievements })}
              />

              <div>
                <label className="mb-1 block text-xs font-medium text-[#444651]">Cover Note / Recruiter Pitch</label>
                <textarea rows={4} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className="mt-8 flex items-center justify-end gap-2.5 pt-4">
              <button type="button" onClick={() => setDrawerOpen(false)} className="ap-press rounded-full bg-[#F4F3FA] px-4 py-2 text-xs font-semibold text-[#1A1B21] hover:bg-[#E9E7EF]">
                Done
              </button>
              <button type="submit" disabled={saving} className="ap-press rounded-full bg-[#00236F] px-5 py-2 text-xs font-bold text-white hover:bg-[#1E3A8A] disabled:opacity-60">
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </motion.aside>
      </div>
    </>
  );
}
