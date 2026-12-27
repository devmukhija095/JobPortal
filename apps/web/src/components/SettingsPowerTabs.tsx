import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderGit2,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type {
  CandidateProject,
  GeneratedQaItem,
  LinkedInConnection,
  ResumeVariant,
} from '../types';

export function ResumesAndProjectsTab({
  onNotice,
}: {
  onNotice: (n: { kind: 'success' | 'warning' | 'error'; text: string }) => void;
}) {
  const [resumes, setResumes] = useState<ResumeVariant[]>([]);
  const [projects, setProjects] = useState<CandidateProject[]>([]);
  const [loading, setLoading] = useState(true);

  const [label, setLabel] = useState('');
  const [targetRole, setTargetRole] = useState('');
  const [skills, setSkills] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const [projName, setProjName] = useState('');
  const [projUrl, setProjUrl] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projTags, setProjTags] = useState('');
  const [addingProject, setAddingProject] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, p] = await Promise.all([api.resumesList(), api.projectsList()]);
      setResumes(r.resumes);
      setProjects(p.projects);
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to load library.' });
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUploadResume = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    try {
      const res = await api.resumesUpload({
        file,
        label: label.trim() || undefined,
        targetRole: targetRole.trim() || undefined,
        skills: skills.trim() || undefined,
        isDefault,
      });
      setResumes((prev) => [
        res.resume,
        ...prev.map((x) => (res.resume.isDefault ? { ...x, isDefault: false } : x)),
      ]);
      setLabel('');
      setTargetRole('');
      setSkills('');
      setIsDefault(false);
      setFile(null);
      onNotice({ kind: 'success', text: `Uploaded resume variant "${res.resume.label}".` });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Resume upload failed.' });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteResume = async (id: string) => {
    try {
      await api.resumesDelete(id);
      setResumes((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not delete resume.' });
    }
  };

  const handleAddProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!projName.trim() || !projUrl.trim()) return;
    setAddingProject(true);
    try {
      const tags = projTags
        .split(/[,;\n]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await api.projectsAdd({
        name: projName.trim(),
        url: projUrl.trim(),
        description: projDesc.trim(),
        tags,
      });
      setProjects((prev) => [res.project, ...prev]);
      setProjName('');
      setProjUrl('');
      setProjDesc('');
      setProjTags('');
      onNotice({ kind: 'success', text: `Added project "${res.project.name}".` });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not add project.' });
    } finally {
      setAddingProject(false);
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      await api.projectsDelete(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not delete project.' });
    }
  };

  if (loading) {
    return (
      <div className="ap-card flex items-center justify-center gap-2 p-10 text-xs text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading resumes &amp; projects...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Multi-Resume Picker Library */}
      <div className="ap-card space-y-4 p-6">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
            <FileText className="h-4 w-4 text-nav" /> Multi-Resume Variants
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Upload role-specific resumes (e.g., Frontend vs Backend). ApplyPilot auto-picks the closest match for every email.
          </p>
        </div>

        <form onSubmit={handleUploadResume} className="grid gap-3 rounded-[24px] bg-well p-4 ring-1 ring-line sm:grid-cols-2">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label (e.g. Frontend CV)"
            className="rounded-[16px] border border-line bg-white px-3 py-2 text-xs outline-none focus:border-pri-line"
          />
          <input
            type="text"
            value={targetRole}
            onChange={(e) => setTargetRole(e.target.value)}
            placeholder="Target Role (e.g. React Engineer)"
            className="rounded-[16px] border border-line bg-white px-3 py-2 text-xs outline-none focus:border-pri-line"
          />
          <input
            type="text"
            value={skills}
            onChange={(e) => setSkills(e.target.value)}
            placeholder="Matching skills (comma-separated)"
            className="rounded-[16px] border border-line bg-white px-3 py-2 text-xs outline-none focus:border-pri-line sm:col-span-2"
          />
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <input
              type="file"
              accept=".pdf,.doc,.docx,.txt"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-xs text-nav file:mr-3 file:rounded-full file:border-0 file:bg-peach file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-link"
            />
            <label className="inline-flex items-center gap-1.5 text-xs text-nav">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="rounded border-line text-link"
              />
              Set as default
            </label>
            <button
              type="submit"
              disabled={uploading || !file}
              className="ap-btn ap-btn-sm ap-btn-primary ml-auto"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Upload Variant
            </button>
          </div>
        </form>

        {resumes.length === 0 ? (
          <p className="text-xs text-muted">No extra resume variants uploaded yet (falls back to your Profile resume).</p>
        ) : (
          <div className="divide-y divide-line rounded-[24px] ring-1 ring-line">
            {resumes.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">{r.label}</span>
                    {r.isDefault && (
                      <span className="rounded-full bg-ok px-2 py-0.5 text-xs font-semibold text-ok-ink ring-1 ring-line-strong">
                        Default
                      </span>
                    )}
                    <span className="text-xs text-muted">{r.filename}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted">
                    {r.targetRole || 'General'}
                    {r.skills.length > 0 ? ` · ${r.skills.join(', ')}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void api.resumesDownload(r.id, r.filename)}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    <Download className="h-3 w-3" /> Download
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteResume(r.id)}
                    className="rounded-full bg-bad p-2.5 text-bad-ink hover:bg-bad"
                    title="Delete resume variant"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Dynamic Project / GitHub Proof Picker */}
      <div className="ap-card space-y-4 p-6">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
            <FolderGit2 className="h-4 w-4 text-nav" /> Project &amp; GitHub Proof
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Matching projects are automatically linked into drafted emails and cover letters based on job stack tags.
          </p>
        </div>

        <form onSubmit={handleAddProject} className="grid gap-3 rounded-[24px] bg-well p-4 ring-1 ring-line sm:grid-cols-2">
          <input
            type="text"
            required
            value={projName}
            onChange={(e) => setProjName(e.target.value)}
            placeholder="Project Name *"
            className="rounded-[16px] border border-line bg-white px-3 py-2 text-xs outline-none focus:border-pri-line"
          />
          <input
            type="url"
            required
            value={projUrl}
            onChange={(e) => setProjUrl(e.target.value)}
            placeholder="https://github.com/you/project *"
            className="rounded-[16px] border border-line bg-white px-3 py-2 text-xs outline-none focus:border-pri-line"
          />
          <input
            type="text"
            value={projDesc}
            onChange={(e) => setProjDesc(e.target.value)}
            placeholder="1-line outcome or description"
            className="rounded-[16px] border border-line bg-white px-3 py-2 text-xs outline-none focus:border-pri-line"
          />
          <input
            type="text"
            value={projTags}
            onChange={(e) => setProjTags(e.target.value)}
            placeholder="Tags (react, typescript, node.js)"
            className="rounded-[16px] border border-line bg-white px-3 py-2 text-xs outline-none focus:border-pri-line"
          />
          <div className="flex justify-end sm:col-span-2">
            <button
              type="submit"
              disabled={addingProject}
              className="ap-btn ap-btn-sm ap-btn-primary"
            >
              {addingProject ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Add Project
            </button>
          </div>
        </form>

        {projects.length === 0 ? (
          <p className="text-xs text-muted">No projects saved yet.</p>
        ) : (
          <div className="divide-y divide-line rounded-[24px] ring-1 ring-line">
            {projects.map((p) => (
              <div key={p.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">{p.name}</span>
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
                    >
                      {p.url} <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  {p.description && <div className="text-xs text-nav">{p.description}</div>}
                  {p.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {p.tags.map((t, i) => (
                        <span key={i} className="rounded-full bg-peach px-2 py-0.5 text-xs font-semibold text-link">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteProject(p.id)}
                  className="rounded-full bg-bad p-2.5 text-bad-ink hover:bg-bad"
                  title="Delete project"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ReferralsAndQaTab({
  onNotice,
}: {
  onNotice: (n: { kind: 'success' | 'warning' | 'error'; text: string }) => void;
}) {
  const [connCount, setConnCount] = useState(0);
  const [csvText, setCsvText] = useState('');
  const [importing, setImporting] = useState(false);
  const [matchCompany, setMatchCompany] = useState('');
  const [matchRole, setMatchRole] = useState('');
  const [matches, setMatches] = useState<Array<{ connection: LinkedInConnection; dmDraft: string }>>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [qaCompany, setQaCompany] = useState('');
  const [qaRole, setQaRole] = useState('');
  const [qaJd, setQaJd] = useState('');
  const [saveToMemory, setSaveToMemory] = useState(true);
  const [qaItems, setQaItems] = useState<GeneratedQaItem[]>([]);
  const [generatingQa, setGeneratingQa] = useState(false);

  useEffect(() => {
    api
      .referralsList()
      .then((res) => setConnCount(res.count))
      .catch(() => undefined);
  }, []);

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const handleImportCsv = async (e: FormEvent) => {
    e.preventDefault();
    if (!csvText.trim()) return;
    setImporting(true);
    try {
      const res = await api.referralsImport(csvText);
      setConnCount(res.importedCount);
      setCsvText('');
      onNotice({ kind: 'success', text: `Imported ${res.importedCount} LinkedIn connection(s).` });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Import failed.' });
    } finally {
      setImporting(false);
    }
  };

  const handleMatch = async (e: FormEvent) => {
    e.preventDefault();
    if (!matchCompany.trim()) return;
    try {
      const res = await api.referralsMatch(matchCompany.trim(), matchRole.trim() || undefined);
      setMatches(res.matches);
      if (res.matches.length === 0) {
        onNotice({ kind: 'warning', text: `No connection matches found for "${matchCompany.trim()}".` });
      }
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Match lookup failed.' });
    }
  };

  const handleGenerateQa = async (e: FormEvent) => {
    e.preventDefault();
    setGeneratingQa(true);
    try {
      const res = await api.qaGenerate({
        company: qaCompany.trim(),
        role: qaRole.trim(),
        jobDescription: qaJd.trim(),
        saveToMemory,
      });
      setQaItems(res.items);
      onNotice({
        kind: 'success',
        text: saveToMemory
          ? `Generated ${res.items.length} answers and saved ${res.savedCount} into Agent Q&A memory.`
          : `Generated ${res.items.length} tailored answers.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Q&A generation failed.' });
    } finally {
      setGeneratingQa(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* LinkedIn Connections Referral-First Checker */}
      <div className="ap-card space-y-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <Users className="h-4 w-4 text-nav" /> LinkedIn Referral-First Checker
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Paste your exported <code>Connections.csv</code> from LinkedIn to match warm referral contacts at target companies.
            </p>
          </div>
          <span className="rounded-full bg-peach px-3 py-1 text-xs font-semibold text-link tabular-nums">
            {connCount} connections saved
          </span>
        </div>

        <form onSubmit={handleImportCsv} className="space-y-2.5">
          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="First Name,Last Name,URL,Email Address,Company,Position,Connected On..."
            className="w-full rounded-[16px] border border-line px-3.5 py-2.5 text-xs outline-none focus:border-pri-line"
          />
          <button
            type="submit"
            disabled={importing || !csvText.trim()}
            className="ap-btn ap-btn-sm ap-btn-primary"
          >
            {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            Import Connections CSV
          </button>
        </form>

        <form onSubmit={handleMatch} className="grid gap-2.5 border-t border-line pt-4 sm:grid-cols-3">
          <input
            type="text"
            value={matchCompany}
            onChange={(e) => setMatchCompany(e.target.value)}
            placeholder="Check company (e.g. Stripe)"
            className="rounded-[16px] border border-line px-3 py-2 text-xs outline-none focus:border-pri-line"
          />
          <input
            type="text"
            value={matchRole}
            onChange={(e) => setMatchRole(e.target.value)}
            placeholder="Role (optional)"
            className="rounded-[16px] border border-line px-3 py-2 text-xs outline-none focus:border-pri-line"
          />
          <button
            type="submit"
            className="ap-btn ap-btn-sm ap-btn-secondary"
          >
            Find Referrals
          </button>
        </form>

        {matches.length > 0 && (
          <div className="space-y-2">
            {matches.map((m) => (
              <div key={m.connection.id} className="space-y-1.5 rounded-[16px] bg-well p-3 text-xs ring-1 ring-line">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-ink">{m.connection.fullName}</span>
                    <span className="ml-2 text-muted">{m.connection.position || m.connection.company}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copy(m.dmDraft, `rf-${m.connection.id}`)}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    {copiedKey === `rf-${m.connection.id}` ? <Check className="h-3 w-3 text-nav" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === `rf-${m.connection.id}` ? 'Copied DM' : 'Copy DM Draft'}
                  </button>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs text-nav">{m.dmDraft}</pre>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Universal Q&A Memory + Project Pitch Generator */}
      <div className="ap-card space-y-4 p-6">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
            <Sparkles className="h-4 w-4 text-nav" /> Universal Q&amp;A Memory &amp; Project Pitch
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Generate polished answers for common application questions and save them directly to Agent Q&amp;A memory.
          </p>
        </div>

        <form onSubmit={handleGenerateQa} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={qaCompany}
              onChange={(e) => setQaCompany(e.target.value)}
              placeholder="Target Company (optional)"
              className="rounded-[16px] border border-line px-3 py-2 text-xs outline-none focus:border-pri-line"
            />
            <input
              type="text"
              value={qaRole}
              onChange={(e) => setQaRole(e.target.value)}
              placeholder="Target Role (optional)"
              className="rounded-[16px] border border-line px-3 py-2 text-xs outline-none focus:border-pri-line"
            />
          </div>
          <textarea
            rows={3}
            value={qaJd}
            onChange={(e) => setQaJd(e.target.value)}
            placeholder="Optional job description snippet to pick the most relevant project..."
            className="w-full rounded-[16px] border border-line px-3.5 py-2 text-xs outline-none focus:border-pri-line"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-nav">
              <input
                type="checkbox"
                checked={saveToMemory}
                onChange={(e) => setSaveToMemory(e.target.checked)}
                className="rounded border-line text-link"
              />
              Save generated answers into Agent Q&amp;A Memory
            </label>
            <button
              type="submit"
              disabled={generatingQa}
              className="ap-btn ap-btn-sm ap-btn-primary"
            >
              {generatingQa ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Generate Q&amp;A &amp; Pitch
            </button>
          </div>
        </form>

        {qaItems.length > 0 && (
          <div className="space-y-2.5 border-t border-line pt-3">
            {qaItems.map((item, i) => (
              <div key={i} className="space-y-1 rounded-[16px] bg-well p-3.5 text-xs ring-1 ring-line">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold capitalize text-ink">{item.questionPattern}</span>
                  <button
                    type="button"
                    onClick={() => void copy(item.answer, `qa-${i}`)}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    {copiedKey === `qa-${i}` ? <Check className="h-3 w-3 text-nav" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === `qa-${i}` ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-nav">{item.answer}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
