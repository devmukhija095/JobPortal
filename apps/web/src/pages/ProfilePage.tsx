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
  chipClass = 'border-[#DEE5F0] bg-[#F7F9FD] text-[#0F1B30]',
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
        <label className="text-xs font-semibold text-[#0F1B30]">{label}</label>
        <span className="text-[11px] font-medium text-[#55627A] tabular-nums">
          {items.length} added
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#DEE5F0] bg-[#F7F9FD] p-2.5 transition focus-within:border-[#204887] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#204887]/10">
        {items.map((item) => {
          const isComplex = item.includes('(');
          return (
            <span
              key={item}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                isComplex
                  ? 'border-[#204887]/30 bg-[#EAF1FF] text-[#204887]'
                  : chipClass
              }`}
            >
              <span>{item}</span>
              <button
                type="button"
                onClick={() => onChange(items.filter((x) => x !== item))}
                className="rounded text-[#55627A] transition hover:text-[#0F1B30]"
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
          className="min-w-[120px] flex-1 rounded-lg border border-dashed border-transparent bg-transparent px-2 py-1 text-xs text-[#0F1B30] placeholder:text-[#55627A] outline-none focus:border-[#DEE5F0]"
        />
        {draft.trim() && (
          <button
            type="button"
            onClick={() => addItem(draft)}
            className="inline-flex items-center gap-1 rounded-lg bg-[#204887] px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-[#173566]"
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
              className="rounded-full border border-[#DEE5F0] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#45536B] transition hover:border-[#204887]/30 hover:bg-[#EAF1FF] hover:text-[#204887]"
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
      <div className="gp-animate-fade-up space-y-3.5">
        {/* Editorial Header */}
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[21px] font-semibold tracking-tight text-[#0F1B30] sm:text-[22px]">
                Candidate Identity &amp; Vault
              </h1>
              {emailConnected !== null && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${
                    emailConnected
                      ? 'bg-[#DCE8FF] text-[#204887] ring-[#204887]/20'
                      : 'bg-[#EAF1FF] text-[#173566] ring-[#173566]/20'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${emailConnected ? 'bg-[#204887]' : 'bg-[#173566]'}`} />
                  {emailConnected ? 'Email: Connected' : 'Email: Setup needed'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#45536B] sm:text-sm">
              {firstName ? `Ready to apply, ${firstName}` : 'Start with your resume'} · Drop your resume once to auto-fill all 14 verified portals.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openEditor('identity')}
              className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#DEE5F0] bg-white px-4 py-2 text-xs font-semibold text-[#0F1B30] shadow-2xs hover:bg-[#F1F5FC]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Edit All Details</span>
            </button>

            <button
              type="button"
              onClick={() => void saveProfile(false)}
              disabled={saving}
              className="ap-press inline-flex items-center gap-1.5 rounded-full border border-[#DEE5F0] bg-white px-4 py-2 text-xs font-semibold text-[#0F1B30] shadow-2xs hover:bg-[#F1F5FC] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Draft'}</span>
            </button>

            <button
              type="button"
              onClick={() => void saveProfile(true)}
              disabled={saving}
              className="ap-press inline-flex items-center gap-2 rounded-full bg-[#204887] px-5 py-2 text-xs font-bold text-white shadow-[0_8px_20px_-6px_rgba(0,35,111,0.48)] hover:bg-[#173566] disabled:opacity-60"
            >
              <span>Save &amp; Choose Platform</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-[14px] bg-[#FEF3F2] px-4 py-3 text-xs font-medium text-[#B42318] ring-1 ring-[#B42318]/20">
            {error}
          </div>
        )}
        {message && (
          <div className="ap-card px-5 py-3.5 text-xs font-medium text-[#204887]">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-[#204887]" />
              <span>{message}</span>
            </div>
            {extractedSummary.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {extractedSummary.map((item) => (
                  <span key={item} className="rounded-full bg-[#EAF1FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#204887]">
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
              className={`group flex cursor-pointer flex-col items-center justify-center rounded-[14px] border border-dashed px-6 py-9 text-center transition-all ${
                dragActive
                  ? 'border-[#204887] bg-[#EAF1FF]'
                  : 'border-[#C6D0E0] bg-[#F7F9FD] hover:border-[#204887]/40 hover:bg-[#EAF1FF]/60'
              }`}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-[14px] bg-white text-[#204887] shadow-sm ring-1 ring-[#DEE5F0]">
                <Upload className="h-5 w-5" />
              </div>
              <h2 className="mt-3 text-sm font-bold text-[#0F1B30]">
                {uploading ? 'Reading & auto-filling your profile…' : 'Drop your resume to auto-fill everything'}
              </h2>
              <p className="mt-1 max-w-md text-xs text-[#45536B]">
                Extracts contact info, skills, education, achievements, and links automatically. PDF, DOC, DOCX, or TXT.
              </p>
              <span className="mt-3.5 inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white">
                <Plus className="h-3.5 w-3.5" /> Choose Resume File
              </span>
              <input type="file" accept=".pdf,.doc,.docx,.txt" disabled={uploading} onChange={handleResumeUpload} className="hidden" />
            </label>
          ) : (
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border border-[#DEE5F0] bg-[#F7F9FD] text-[#204887] shadow-2xs">
                  <FileText className="h-4 w-4" />
                  <span className="text-[8px] font-bold tracking-wider">PDF</span>
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-bold text-[#0F1B30]">
                      {profile.resumeFilename} · Active Resume · {Math.max(1, Math.round(profile.resumeSize / 1024))} KB
                    </span>
                    <Link
                      to="/settings?tab=resumes"
                      className="rounded-full bg-[#EAF1FF] px-2.5 py-0.5 text-[10px] font-bold text-[#204887] hover:bg-[#DCE8FF]"
                    >
                      {variantCount > 0 ? `${variantCount} role-tailored variant${variantCount === 1 ? '' : 's'}` : 'Manage variants'}
                    </Link>
                  </div>
                  <p className="mt-0.5 text-xs text-[#45536B] tabular-nums">
                    Parsed highlights: {form.skills.length} skills · {projects.length} projects · {form.preferredRoles.length} target role(s)
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <a
                  href={api.downloadResumeUrl()}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#DEE5F0] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0F1B30] hover:bg-[#F1F5FC]"
                >
                  <Download className="h-3.5 w-3.5" /> View
                </a>
                <button
                  type="button"
                  disabled={analyzing || uploading}
                  onClick={handleAnalyzeExistingResume}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#DEE5F0] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#204887] hover:bg-[#EAF1FF] disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                  {analyzing ? 'Analyzing…' : 'Re-analyze'}
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#204887]/25 bg-[#EAF1FF] px-3.5 py-1.5 text-xs font-bold text-[#204887] hover:bg-[#DCE8FF]">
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
          <div className="ap-identity-mesh flex flex-col justify-between overflow-hidden rounded-[14px] p-6 text-white border border-[#183462] lg:col-span-5">
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-[14px] bg-white/14 text-lg font-bold tracking-tight ring-1 ring-white/25 backdrop-blur-xs">
                    {initials}
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate text-[17px] font-semibold tracking-tight text-white">
                      {form.fullName.trim() || 'Your Name'}
                    </h2>
                    <p className="truncate text-xs text-[#D3E1FA]">
                      {form.headline.trim() || 'Add your target role headline'}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-semibold tabular-nums ring-1 ring-white/15">
                  {form.yearsExperience || 0} yrs
                </span>
              </div>

              {/* Glass Readiness Module with Circular SVG Ring */}
              <div className="flex items-center gap-4 rounded-[14px] border border-white/12 bg-white/8 p-4 backdrop-blur-xs">
                <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
                  <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                    <circle cx="32" cy="32" r={ringRadius} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="5" />
                    <circle
                      cx="32"
                      cy="32"
                      r={ringRadius}
                      fill="none"
                      stroke="#85B2F9"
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
                        c.ok ? 'hover:bg-white/8' : 'bg-white/10 ring-1 ring-[#85B2F9] hover:bg-white/15'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {c.ok ? (
                          <CheckCircle2 className="h-3 w-3 shrink-0 text-[#85B2F9]" />
                        ) : (
                          <AlertCircle className="h-3 w-3 shrink-0 text-[#85B2F9]" />
                        )}
                        <span className={`truncate ${c.ok ? 'text-white' : 'font-semibold text-[#D3E1FA]'}`}>
                          {c.label}
                        </span>
                      </span>
                      <span className={`shrink-0 text-[10px] font-bold ${c.ok ? 'text-[#85B2F9]' : 'rounded bg-[#EAF1FF] px-1.5 py-0.5 text-[#0F1B30]'}`}>
                        {c.ok ? 'Complete' : 'Action'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Clean Full-Readable Details (No Truncation Cutoffs) */}
              <div className="grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#D3E1FA]">Location</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-white">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[#85b2f9]" />
                    <span>
                      {[form.location, form.state].filter(Boolean).join(', ') || 'Not set'}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#D3E1FA]">Notice Period</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-white">
                    <Briefcase className="h-3.5 w-3.5 shrink-0 text-[#85b2f9]" />
                    <span>{form.noticePeriod.trim() || 'Open / Immediate'}</span>
                  </div>
                </div>
                {(form.highestDegree || form.university) && (
                  <div className="sm:col-span-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#D3E1FA]">Education</div>
                    <div className="mt-0.5 flex items-start gap-1.5 leading-snug text-white">
                      <GraduationCap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#85b2f9]" />
                      <span>{[form.highestDegree, form.university].filter(Boolean).join(', ')}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Portfolio Projects Strip */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#D3E1FA]">
                  <span>Portfolio Projects</span>
                  <Link to="/settings?tab=resumes" className="text-[#D3E1FA] normal-case hover:underline">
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
                    className="block rounded-lg border border-dashed border-white/25 px-3 py-2 text-[11px] text-[#D3E1FA] hover:bg-white/8"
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
                <span className="inline-flex items-center gap-1 rounded-full bg-[#85B2F9]/15 px-3 py-1 font-medium text-[#D3E1FA]">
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
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EAF1FF] text-[#204887]">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="text-sm font-bold tracking-tight text-[#0F1B30]">
                    Quick Essentials
                  </h2>
                </div>
                <span className="text-[11px] font-medium text-[#55627A]">
                  Auto-synced to job forms
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0F1B30]">Full Name</label>
                  <input
                    type="text"
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    placeholder="e.g. Alex Rivera"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0F1B30]">Application Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="you@example.com"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0F1B30]">Phone / Mobile</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+91 98765 43210"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#0F1B30]">Target City</label>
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
            <div className="border-t border-[#DEE5F0]/80 pt-4">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#45536B]">ATS Section Completion</span>
                <span className="text-[11px] font-medium text-[#55627A] tabular-nums">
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
                          ? 'bg-[#DCE8FF] text-[#204887] ring-[#204887]/20 hover:bg-[#DCE8FF]'
                          : 'bg-[#EAF1FF] text-[#173566] ring-[#173566]/25 hover:bg-[#DCE8FF]'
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
        <div onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-[#0F1B30]/25 backdrop-blur-xs" />

        <motion.aside
          initial={false}
          animate={{ x: drawerOpen ? 0 : '100%' }}
          transition={springs.gentle}
          className="fixed inset-y-0 right-0 flex w-full max-w-2xl flex-col border-l border-[#DEE5F0] bg-white shadow-2xl"
        >
          <div className="flex items-center justify-between px-6 pb-3 pt-5">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-[#0F1B30]">Complete Application Details</h2>
              <p className="text-xs text-[#45536B]">
                Pre-fills personal info, address, education, EEO disclosures, and custom links.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close profile details drawer"
              className="ap-press flex h-8 w-8 items-center justify-center rounded-full bg-[#F1F5FC] text-[#45536B] hover:bg-[#EEF2F8]"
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
                    active ? 'text-white' : 'bg-[#F1F5FC] text-[#45536B] hover:bg-[#EEF2F8]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="ap-profile-drawer-tab"
                      transition={springs.snappy}
                      className="absolute inset-0 rounded-full bg-[#204887] shadow-xs"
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
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Full Name *</label>
                <input type="text" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Application Email *</label>
                <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Phone / Mobile *</label>
                <input type="tel" required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Date of Birth (DOB)</label>
                <input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Gender</label>
                <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} className="ap-field">
                  <option value="">Select gender...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Nationality / Citizenship</label>
                <input type="text" value={form.nationality} onChange={(e) => setForm({ ...form, nationality: e.target.value })} placeholder="e.g. Indian" className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Languages Known</label>
                <input type="text" value={form.languagesKnown} onChange={(e) => setForm({ ...form, languagesKnown: e.target.value })} placeholder="e.g. English, Hindi" className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'address' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Street Address / Locality</label>
                <input type="text" value={form.streetAddress} onChange={(e) => setForm({ ...form, streetAddress: e.target.value })} placeholder="e.g. 42 Indiranagar" className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Current City</label>
                <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">State / Province</label>
                <input type="text" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Country</label>
                <input type="text" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">PIN / Postal / ZIP Code</label>
                <input type="text" value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'education' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Highest Degree / Qualification</label>
                <input type="text" value={form.highestDegree} onChange={(e) => setForm({ ...form, highestDegree: e.target.value })} placeholder="e.g. B.Tech / B.E." className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Field of Study / Branch</label>
                <input type="text" value={form.fieldOfStudy} onChange={(e) => setForm({ ...form, fieldOfStudy: e.target.value })} placeholder="e.g. Computer Science" className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#45536B]">University / College Name</label>
                <input type="text" value={form.university} onChange={(e) => setForm({ ...form, university: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Graduation Year</label>
                <input type="text" value={form.graduationYear} onChange={(e) => setForm({ ...form, graduationYear: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">CGPA / Percentage</label>
                <input type="text" value={form.cgpaOrPercentage} onChange={(e) => setForm({ ...form, cgpaOrPercentage: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className={drawerTab === 'eligibility' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Headline / Current Role</label>
                <input type="text" value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Current / Last Company</label>
                <input type="text" value={form.currentCompany} onChange={(e) => setForm({ ...form, currentCompany: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Years of Experience</label>
                <input type="number" min={0} max={60} step="0.5" value={form.yearsExperience} onChange={(e) => setForm({ ...form, yearsExperience: Number(e.target.value) || 0 })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Notice Period</label>
                <input type="text" value={form.noticePeriod} onChange={(e) => setForm({ ...form, noticePeriod: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Current CTC</label>
                <input type="text" value={form.currentCtc} onChange={(e) => setForm({ ...form, currentCtc: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Expected CTC</label>
                <input type="text" value={form.expectedCtc} onChange={(e) => setForm({ ...form, expectedCtc: e.target.value })} className="ap-field" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Work Authorization</label>
                <input type="text" value={form.workAuthorization} onChange={(e) => setForm({ ...form, workAuthorization: e.target.value })} className="ap-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Work Mode</label>
                <select value={form.workModePreference} onChange={(e) => setForm({ ...form, workModePreference: e.target.value })} className="ap-field">
                  <option value="">Any / Flexible</option>
                  <option value="Hybrid">Hybrid</option>
                  <option value="Remote">Remote</option>
                  <option value="On-site">On-site</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Requires Sponsorship?</label>
                <select value={form.requiresSponsorship ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, requiresSponsorship: e.target.value === 'yes' })} className="ap-field">
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Willing to Relocate?</label>
                <select value={form.willingToRelocate ? 'yes' : 'no'} onChange={(e) => setForm({ ...form, willingToRelocate: e.target.value === 'yes' })} className="ap-field">
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Disability Disclosure (EEO)</label>
                <select value={form.disabilityStatus} onChange={(e) => setForm({ ...form, disabilityStatus: e.target.value })} className="ap-field">
                  <option value="">Prefer not to say</option>
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Veteran Status (EEO)</label>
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
                  <label className="mb-1 block text-xs font-medium text-[#45536B]">LinkedIn</label>
                  <input type="url" value={form.linkedinUrl} onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })} className="ap-field" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#45536B]">GitHub</label>
                  <input type="url" value={form.githubUrl} onChange={(e) => setForm({ ...form, githubUrl: e.target.value })} className="ap-field" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#45536B]">Portfolio</label>
                  <input type="url" value={form.portfolioUrl} onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })} className="ap-field" />
                </div>
              </div>

              <TagInput
                label="Target Job Titles"
                placeholder="e.g. Frontend Engineer"
                items={form.preferredRoles}
                chipClass="border-[#204887]/20 bg-[#DCE8FF] text-[#204887]"
                suggestions={['Full Stack Engineer', 'Frontend Developer', 'Software Engineer']}
                onChange={(preferredRoles) => setForm({ ...form, preferredRoles })}
              />

              <TagInput
                label="Preferred Locations"
                placeholder="e.g. Bengaluru, Remote"
                items={form.preferredLocations}
                chipClass="border-[#204887]/20 bg-[#EAF1FF] text-[#204887]"
                suggestions={['Bengaluru', 'Remote', 'Pune', 'Hyderabad']}
                onChange={(preferredLocations) => setForm({ ...form, preferredLocations })}
              />

              <TagInput
                label="Achievements, Awards & Certifications"
                placeholder="e.g. Hackathon Finalist, AWS Certified..."
                items={form.achievements}
                chipClass="border-[#173566]/20 bg-[#EAF1FF] text-[#173566]"
                suggestions={['Winner — College Tech Hackathon', 'Solved 300+ DSA problems', 'AWS Certified Cloud Practitioner']}
                onChange={(achievements) => setForm({ ...form, achievements })}
              />

              <div>
                <label className="mb-1 block text-xs font-medium text-[#45536B]">Cover Note / Recruiter Pitch</label>
                <textarea rows={4} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className="ap-field" />
              </div>
            </div>

            <div className="mt-8 flex items-center justify-end gap-2.5 pt-4">
              <button type="button" onClick={() => setDrawerOpen(false)} className="ap-press rounded-full bg-[#F1F5FC] px-4 py-2 text-xs font-semibold text-[#0F1B30] hover:bg-[#EEF2F8]">
                Done
              </button>
              <button type="submit" disabled={saving} className="ap-press rounded-full bg-[#204887] px-5 py-2 text-xs font-bold text-white hover:bg-[#173566] disabled:opacity-60">
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </motion.aside>
      </div>
    </>
  );
}
