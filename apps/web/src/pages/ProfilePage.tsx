import {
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
import { api } from '../api/client';
import { springs } from '../lib/motion-tokens';
import type { CandidateProfile } from '../types';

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
  chipClass = 'bg-[#eaf1ff] text-[#204887]',
  onChange,
}: TagInputProps) {
  const [draft, setDraft] = useState('');

  function addItem(raw: string) {
    const clean = raw.trim();
    if (!clean) return;
    if (items.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      setDraft('');
      return;
    }
    onChange([...items, clean]);
    setDraft('');
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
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
      <label className="mb-1.5 block text-xs font-semibold text-slate-600">{label}</label>
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/85 p-2 transition focus-within:bg-white focus-within:ring-2 focus-within:ring-[#204887]/20">
        {items.map((item) => (
          <span
            key={item}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold ${chipClass}`}
          >
            <span>{item}</span>
            <button
              type="button"
              onClick={() => onChange(items.filter((x) => x !== item))}
              className="rounded opacity-70 transition hover:opacity-100"
              aria-label={`Remove ${item}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => addItem(draft)}
          placeholder={items.length === 0 ? placeholder : 'Add & press Enter...'}
          className="min-w-[130px] flex-1 bg-transparent px-1.5 py-1 text-sm text-slate-900 placeholder:text-slate-400 outline-none"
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
              className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-[#eaf1ff] hover:text-[#204887]"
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
  const [form, setForm] = useState(profile);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [message, setMessage] = useState('');
  const [extractedSummary, setExtractedSummary] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('identity');

  useEffect(() => {
    setForm(profile);
  }, [profile]);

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
        skills: form.skills,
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
      if (goNext) {
        onContinueToPlatforms();
      }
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
      setForm(res.profile);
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
      setForm(res.profile);
      onProfileUpdated(res.profile);
      const count = res.extractedFields?.length ?? 0;
      if (count > 0 && res.extractedFields) {
        setExtractedSummary(res.extractedFields);
        setMessage(
          `Re-analyzed "${res.profile.resumeFilename}" and populated ${count} profile field(s).`,
        );
      } else {
        setMessage(
          `No additional structured fields could be read from "${res.profile.resumeFilename}".`,
        );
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
    if (file) {
      await processResumeFile(file);
    }
  }

  const readiness = useMemo(() => {
    const checks = [
      { label: 'Name & Role Headline', ok: Boolean(form.fullName.trim() && form.headline.trim()) },
      { label: 'Email & Mobile', ok: Boolean(form.email.trim() && form.phone.trim()) },
      {
        label: 'Personal & Address (DOB, Gender, PIN)',
        ok: Boolean(form.dateOfBirth.trim() && form.gender.trim() && form.postalCode.trim()),
      },
      {
        label: 'Education Background',
        ok: Boolean(form.highestDegree.trim() && form.university.trim()),
      },
      { label: 'Skills & Target Roles', ok: form.skills.length > 0 && form.preferredRoles.length > 0 },
      { label: 'Resume Attached', ok: Boolean(profile.resumeFilename) },
    ];
    const done = checks.filter((c) => c.ok).length;
    return {
      checks,
      percent: Math.round((done / checks.length) * 100),
    };
  }, [form, profile.resumeFilename]);

  const openEditor = (tab: DrawerTab) => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const firstName = form.fullName.trim().split(/\s+/)[0];

  return (
    <>
      <div className="gp-animate-fade-up mx-auto max-w-5xl space-y-6 px-4 pb-16 pt-6 sm:px-6">
        {/* Minimal Editorial Welcome Header */}
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#204887]/80">
              Candidate Identity &amp; Vault
            </p>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-[2rem]">
              {firstName ? `Ready to apply, ${firstName}` : 'Start with your resume'}
            </h1>
            <p className="max-w-lg text-sm text-slate-500">
              Drop your resume once. ApplyPilot reads your profile and fills job applications across all 14 portals automatically.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openEditor('identity')}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.08)] hover:text-[#204887]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Edit All Details</span>
            </button>

            <button
              type="button"
              onClick={() => void saveProfile(false)}
              disabled={saving}
              className="ap-press inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.08)] hover:text-[#204887] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Draft'}</span>
            </button>

            <button
              type="button"
              onClick={() => void saveProfile(true)}
              disabled={saving}
              className="ap-press inline-flex items-center gap-2 rounded-full bg-[#204887] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_20px_-6px_rgba(32,72,135,0.5)] hover:bg-[#173566] disabled:opacity-60"
            >
              <span>Save &amp; Select Platform</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-2xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 shadow-2xs">
            {error}
          </div>
        )}
        {message && (
          <div className="rounded-2xl bg-white px-5 py-3.5 text-xs font-medium text-[#204887] shadow-[0_6px_22px_-10px_rgba(32,72,135,0.22)]">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-[#204887]" />
              <span>{message}</span>
            </div>
            {extractedSummary.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {extractedSummary.map((item) => (
                  <span
                    key={item}
                    className="rounded-full bg-[#eaf1ff] px-2.5 py-0.5 text-[11px] font-semibold text-[#204887]"
                  >
                    ✓ {item}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Magic Resume Dropzone Hero Card */}
        <div className="ap-card p-6 sm:p-7">
          {!profile.resumeFilename ? (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl px-6 py-10 text-center transition-all duration-300 ${
                dragActive
                  ? 'bg-[#e3edff] ring-2 ring-[#204887]/40'
                  : 'bg-[#f6f8fc] hover:bg-[#edf3ff]'
              }`}
            >
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-[#204887] shadow-[0_8px_20px_-6px_rgba(32,72,135,0.2)] transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:scale-105">
                <Upload className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-base font-bold tracking-tight text-slate-900">
                {uploading ? 'Reading & auto-filling your profile…' : 'Drop your resume to auto-fill everything'}
              </h2>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Extracts contact info, skills, education, DOB, achievements, and links instantly. Supports PDF, DOC, DOCX, and TXT.
              </p>
              <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white shadow-xs transition group-hover:bg-[#173566]">
                <Plus className="h-3.5 w-3.5" />
                <span>Choose Resume File</span>
              </span>
              <input
                type="file"
                accept=".pdf,.doc,.docx,.txt"
                disabled={uploading}
                onChange={handleResumeUpload}
                className="hidden"
              />
            </label>
          ) : (
            <div className="flex flex-col justify-between gap-4 rounded-2xl bg-[#f5f8fe] p-5 sm:flex-row sm:items-center">
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-700">
                  <FileText className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-bold text-slate-900">
                      {profile.resumeFilename}
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                      Active Resume
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {Math.max(1, Math.round(profile.resumeSize / 1024))} KB · Automatically attached on job forms
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={api.downloadResumeUrl()}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:text-[#204887]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>View</span>
                </a>
                <button
                  type="button"
                  disabled={analyzing || uploading}
                  onClick={handleAnalyzeExistingResume}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-[#204887] shadow-2xs transition hover:bg-[#eaf1ff] disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                  <span>{analyzing ? 'Analyzing…' : 'Re-analyze'}</span>
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#204887] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#173566]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploading ? 'Uploading…' : 'Replace'}</span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.txt"
                    disabled={uploading}
                    onChange={handleResumeUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Auto-Filled Candidate Bento + Inline Essentials */}
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Persona & Readiness Bento (5 cols) */}
          <div className="flex flex-col justify-between overflow-hidden rounded-3xl bg-gradient-to-br from-[#162d54] via-[#1c3d72] to-[#204887] p-6 text-white shadow-[0_20px_44px_-16px_rgba(32,72,135,0.45)] lg:col-span-5">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-blue-200/80">
                    Candidate Card
                  </span>
                  <h2 className="mt-1 text-xl font-bold tracking-tight text-white">
                    {form.fullName.trim() || 'Your Name'}
                  </h2>
                  <p className="text-xs text-blue-100/85">
                    {form.headline.trim() || 'Upload resume or fill headline'}
                  </p>
                </div>
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tabular-nums backdrop-blur-xs">
                  {form.yearsExperience || 0} yrs
                </span>
              </div>

              {/* Smooth Readiness Bar */}
              <div className="mt-6 rounded-2xl bg-white/10 p-3.5 backdrop-blur-xs">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-blue-100">Application Readiness</span>
                  <span className="font-mono tabular-nums text-white">{readiness.percent}%</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#85b2f9] to-emerald-300 transition-all duration-500"
                    style={{ width: `${readiness.percent}%` }}
                  />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-1.5">
                  {readiness.checks.map((c) => (
                    <div key={c.label} className="flex items-center gap-1.5 text-[11px]">
                      <CheckCircle2
                        className={`h-3 w-3 shrink-0 ${
                          c.ok ? 'text-emerald-300' : 'text-white/30'
                        }`}
                      />
                      <span className={`truncate ${c.ok ? 'text-white' : 'text-blue-100/60'}`}>
                        {c.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-5 space-y-2 text-xs text-blue-100/90">
                <div className="flex items-center gap-2">
                  <MapPin className="h-3.5 w-3.5 text-[#85b2f9]" />
                  <span className="truncate">
                    {form.location.trim() || 'City not set'}
                    {form.state.trim() ? `, ${form.state}` : ''}
                    {form.postalCode.trim() ? ` · ${form.postalCode}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Briefcase className="h-3.5 w-3.5 text-[#85b2f9]" />
                  <span className="truncate">
                    {form.noticePeriod.trim() || 'Notice period open'}
                    {form.expectedCtc.trim() ? ` · Expected: ${form.expectedCtc}` : ''}
                  </span>
                </div>
                {(form.highestDegree || form.university) && (
                  <div className="flex items-center gap-2">
                    <GraduationCap className="h-3.5 w-3.5 text-[#85b2f9]" />
                    <span className="truncate">
                      {[form.highestDegree, form.university].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-white/15 pt-4 text-xs">
              {form.linkedinUrl && (
                <a
                  href={form.linkedinUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-blue-100 hover:text-white"
                >
                  <Linkedin className="h-3.5 w-3.5" /> LinkedIn
                </a>
              )}
              {form.githubUrl && (
                <a
                  href={form.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-blue-100 hover:text-white"
                >
                  <Globe className="h-3.5 w-3.5" /> GitHub
                </a>
              )}
              {form.achievements.length > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-200">
                  <Award className="h-3.5 w-3.5" /> {form.achievements.length} award(s)
                </span>
              )}
            </div>
          </div>

          {/* Right Essential Snapshot & Quick Pill Controls (7 cols) */}
          <div className="ap-card flex flex-col justify-between space-y-5 p-6 lg:col-span-7">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold tracking-tight text-slate-900">
                  Quick Essentials
                </h2>
                <button
                  type="button"
                  onClick={() => openEditor('identity')}
                  className="text-xs font-semibold text-[#204887] hover:underline"
                >
                  Open full editor →
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    placeholder="e.g. Aarav Sharma"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">
                    Application Email
                  </label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="you@example.com"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">
                    Phone / Mobile
                  </label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+91 98765 43210"
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">
                    Target City
                  </label>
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
                label="Core Skills"
                placeholder="Type a skill & press Enter..."
                items={form.skills}
                suggestions={['React', 'TypeScript', 'Node.js', 'Python', 'AWS']}
                onChange={(skills) => setForm({ ...form, skills })}
              />
            </div>

            {/* Smooth Section Quick-Jump Pills that slide open the full editor drawer */}
            <div className="rounded-2xl bg-slate-50/90 p-3.5">
              <div className="mb-2 text-[11px] font-semibold text-slate-500">
                Fine-tune detailed sections for ATS questionnaires
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DRAWER_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => openEditor(tab.id)}
                    className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-[#eaf1ff] hover:text-[#204887]"
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Smooth Slide-Over Full Profile Editor Drawer (kept mounted in DOM so resume autofill stays synced & accessible) */}
      <div
        className={`fixed inset-0 z-50 transition-opacity duration-300 ${
          drawerOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-hidden={!drawerOpen}
      >
        <div
          onClick={() => setDrawerOpen(false)}
          className="absolute inset-0 bg-slate-900/20 backdrop-blur-xs"
        />

        <motion.aside
          initial={false}
          animate={{ x: drawerOpen ? 0 : '100%' }}
          transition={springs.gentle}
          className="fixed inset-y-0 right-0 flex w-full max-w-2xl flex-col bg-white shadow-2xl"
        >
          {/* Drawer Header */}
          <div className="flex items-center justify-between px-6 pb-3 pt-5">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-slate-900">
                Complete Application Details
              </h2>
              <p className="text-xs text-slate-500">
                Pre-fills personal info, address, education, EEO disclosures, and custom links.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close profile details drawer"
              className="ap-press flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Drawer Pill Tabs with Smooth Shared Indicator */}
          <div className="flex flex-wrap gap-1 px-6 pb-4">
            {DRAWER_TABS.map((t) => {
              const active = drawerTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDrawerTab(t.id)}
                  className={`ap-press relative rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                    active ? 'text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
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

          {/* Form inside Drawer */}
          <form onSubmit={handleSubmit} className="ap-scroll flex-1 overflow-y-auto px-6 pb-8">
            <div className={drawerTab === 'identity' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Full Name *</label>
                <input
                  type="text"
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Application Email *
                </label>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Phone / Mobile *
                </label>
                <input
                  type="tel"
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Date of Birth (DOB)
                </label>
                <input
                  type="date"
                  value={form.dateOfBirth}
                  onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Gender</label>
                <select
                  value={form.gender}
                  onChange={(e) => setForm({ ...form, gender: e.target.value })}
                  className="ap-field"
                >
                  <option value="">Select gender...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Nationality / Citizenship
                </label>
                <input
                  type="text"
                  value={form.nationality}
                  onChange={(e) => setForm({ ...form, nationality: e.target.value })}
                  placeholder="e.g. Indian"
                  className="ap-field"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Languages Known
                </label>
                <input
                  type="text"
                  value={form.languagesKnown}
                  onChange={(e) => setForm({ ...form, languagesKnown: e.target.value })}
                  placeholder="e.g. English, Hindi"
                  className="ap-field"
                />
              </div>
            </div>

            <div className={drawerTab === 'address' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Street Address / Locality
                </label>
                <input
                  type="text"
                  value={form.streetAddress}
                  onChange={(e) => setForm({ ...form, streetAddress: e.target.value })}
                  placeholder="e.g. 42 Malviya Nagar"
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Current City</label>
                <input
                  type="text"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  State / Province
                </label>
                <input
                  type="text"
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Country</label>
                <input
                  type="text"
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  PIN / Postal / ZIP Code
                </label>
                <input
                  type="text"
                  value={form.postalCode}
                  onChange={(e) => setForm({ ...form, postalCode: e.target.value })}
                  className="ap-field"
                />
              </div>
            </div>

            <div className={drawerTab === 'education' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Highest Degree / Qualification
                </label>
                <input
                  type="text"
                  value={form.highestDegree}
                  onChange={(e) => setForm({ ...form, highestDegree: e.target.value })}
                  placeholder="e.g. B.Tech / B.E."
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Field of Study / Branch
                </label>
                <input
                  type="text"
                  value={form.fieldOfStudy}
                  onChange={(e) => setForm({ ...form, fieldOfStudy: e.target.value })}
                  placeholder="e.g. Computer Science"
                  className="ap-field"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  University / College Name
                </label>
                <input
                  type="text"
                  value={form.university}
                  onChange={(e) => setForm({ ...form, university: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Graduation Year
                </label>
                <input
                  type="text"
                  value={form.graduationYear}
                  onChange={(e) => setForm({ ...form, graduationYear: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  CGPA / Percentage
                </label>
                <input
                  type="text"
                  value={form.cgpaOrPercentage}
                  onChange={(e) => setForm({ ...form, cgpaOrPercentage: e.target.value })}
                  className="ap-field"
                />
              </div>
            </div>

            <div className={drawerTab === 'eligibility' ? 'grid gap-4 sm:grid-cols-2' : 'hidden'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Headline / Current Role
                </label>
                <input
                  type="text"
                  value={form.headline}
                  onChange={(e) => setForm({ ...form, headline: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Current / Last Company
                </label>
                <input
                  type="text"
                  value={form.currentCompany}
                  onChange={(e) => setForm({ ...form, currentCompany: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Years of Experience
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  step="0.5"
                  value={form.yearsExperience}
                  onChange={(e) =>
                    setForm({ ...form, yearsExperience: Number(e.target.value) || 0 })
                  }
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Notice Period
                </label>
                <input
                  type="text"
                  value={form.noticePeriod}
                  onChange={(e) => setForm({ ...form, noticePeriod: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Current CTC</label>
                <input
                  type="text"
                  value={form.currentCtc}
                  onChange={(e) => setForm({ ...form, currentCtc: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Expected CTC</label>
                <input
                  type="text"
                  value={form.expectedCtc}
                  onChange={(e) => setForm({ ...form, expectedCtc: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Work Authorization
                </label>
                <input
                  type="text"
                  value={form.workAuthorization}
                  onChange={(e) => setForm({ ...form, workAuthorization: e.target.value })}
                  className="ap-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Work Mode</label>
                <select
                  value={form.workModePreference}
                  onChange={(e) => setForm({ ...form, workModePreference: e.target.value })}
                  className="ap-field"
                >
                  <option value="">Any / Flexible</option>
                  <option value="Hybrid">Hybrid</option>
                  <option value="Remote">Remote</option>
                  <option value="On-site">On-site</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Requires Sponsorship?
                </label>
                <select
                  value={form.requiresSponsorship ? 'yes' : 'no'}
                  onChange={(e) =>
                    setForm({ ...form, requiresSponsorship: e.target.value === 'yes' })
                  }
                  className="ap-field"
                >
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Willing to Relocate?
                </label>
                <select
                  value={form.willingToRelocate ? 'yes' : 'no'}
                  onChange={(e) =>
                    setForm({ ...form, willingToRelocate: e.target.value === 'yes' })
                  }
                  className="ap-field"
                >
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Disability Disclosure (EEO)
                </label>
                <select
                  value={form.disabilityStatus}
                  onChange={(e) => setForm({ ...form, disabilityStatus: e.target.value })}
                  className="ap-field"
                >
                  <option value="">Prefer not to say</option>
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Veteran Status (EEO)
                </label>
                <select
                  value={form.veteranStatus}
                  onChange={(e) => setForm({ ...form, veteranStatus: e.target.value })}
                  className="ap-field"
                >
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
                  <label className="mb-1 block text-xs font-medium text-slate-600">LinkedIn</label>
                  <input
                    type="url"
                    value={form.linkedinUrl}
                    onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })}
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">GitHub</label>
                  <input
                    type="url"
                    value={form.githubUrl}
                    onChange={(e) => setForm({ ...form, githubUrl: e.target.value })}
                    className="ap-field"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Portfolio</label>
                  <input
                    type="url"
                    value={form.portfolioUrl}
                    onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })}
                    className="ap-field"
                  />
                </div>
              </div>

              <TagInput
                label="Target Job Titles"
                placeholder="e.g. Frontend Engineer"
                items={form.preferredRoles}
                chipClass="bg-emerald-50 text-emerald-700"
                suggestions={['Full Stack Engineer', 'Frontend Developer', 'Software Engineer']}
                onChange={(preferredRoles) => setForm({ ...form, preferredRoles })}
              />

              <TagInput
                label="Preferred Locations"
                placeholder="e.g. Bengaluru, Remote"
                items={form.preferredLocations}
                chipClass="bg-sky-50 text-sky-700"
                suggestions={['Bengaluru', 'Remote', 'Pune', 'Hyderabad']}
                onChange={(preferredLocations) => setForm({ ...form, preferredLocations })}
              />

              <TagInput
                label="Achievements, Awards & Certifications"
                placeholder="e.g. Hackathon Finalist, AWS Certified..."
                items={form.achievements}
                chipClass="bg-amber-50 text-amber-800"
                suggestions={[
                  'Winner — College Tech Hackathon',
                  'Solved 300+ DSA problems',
                  'AWS Certified Cloud Practitioner',
                ]}
                onChange={(achievements) => setForm({ ...form, achievements })}
              />

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Cover Note / Recruiter Pitch
                </label>
                <textarea
                  rows={4}
                  value={form.summary}
                  onChange={(e) => setForm({ ...form, summary: e.target.value })}
                  className="ap-field"
                />
              </div>
            </div>

            <div className="mt-8 flex items-center justify-end gap-2.5 pt-4">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="ap-press rounded-full bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200"
              >
                Done
              </button>
              <button
                type="submit"
                disabled={saving}
                className="ap-press rounded-full bg-[#204887] px-5 py-2 text-xs font-semibold text-white hover:bg-[#173566] disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </motion.aside>
      </div>
    </>
  );
}
