import {
  Download,
  ExternalLink,
  FileText,
  FolderGit2,
  Loader2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { CandidateProject, ResumeVariant } from '../types';

export function ProfileLibrarySection({
  onNotice,
}: {
  onNotice?: (n: { kind: 'success' | 'warning' | 'error'; text: string }) => void;
}) {
  const [resumes, setResumes] = useState<ResumeVariant[]>([]);
  const [projects, setProjects] = useState<CandidateProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [localNotice, setLocalNotice] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);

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

  const emitNotice = useCallback(
    (n: { kind: 'success' | 'warning' | 'error'; text: string }) => {
      if (onNotice) onNotice(n);
      else setLocalNotice(n);
    },
    [onNotice],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, p] = await Promise.all([api.resumesList(), api.projectsList()]);
      setResumes(r.resumes);
      setProjects(p.projects);
    } catch (err) {
      emitNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to load library.' });
    } finally {
      setLoading(false);
    }
  }, [emitNotice]);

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
      emitNotice({ kind: 'success', text: `Uploaded resume variant "${res.resume.label}".` });
    } catch (err) {
      emitNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Resume upload failed.' });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteResume = async (id: string) => {
    try {
      await api.resumesDelete(id);
      setResumes((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      emitNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not delete resume.' });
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
      emitNotice({ kind: 'success', text: `Added project "${res.project.name}".` });
    } catch (err) {
      emitNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not add project.' });
    } finally {
      setAddingProject(false);
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      await api.projectsDelete(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      emitNotice({ kind: 'error', text: err instanceof Error ? err.message : 'Could not delete project.' });
    }
  };

  if (loading) {
    return (
      <div className="ap-card flex items-center justify-center gap-2 p-8 text-xs text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading resume variants &amp; projects...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {localNotice && !onNotice && (
        <div
          role={localNotice.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2 rounded-[16px] px-4 py-2.5 text-xs font-medium ring-1 ${
            localNotice.kind === 'success'
              ? 'bg-ok text-ok-ink ring-transparent'
              : localNotice.kind === 'warning'
                ? 'bg-peach text-ink ring-pri-line'
                : 'bg-bad text-bad-ink ring-bad-ink/20'
          }`}
        >
          <span>{localNotice.text}</span>
          <button
            type="button"
            onClick={() => setLocalNotice(null)}
            className="text-xs font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Multi-Resume Picker Library */}
        <div className="ap-card space-y-4 p-5">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <FileText className="h-4 w-4 text-nav" /> Resume Variants
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Upload role-specific resumes (e.g., Frontend vs Backend). Outreach auto-picks the closest match.
            </p>
          </div>

          <form onSubmit={handleUploadResume} className="grid gap-2.5 rounded-[18px] bg-well p-3.5 ring-1 ring-line sm:grid-cols-2">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Label (e.g. Frontend CV)"
              aria-label="Resume variant label"
              className="ap-field bg-white"
            />
            <input
              type="text"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              placeholder="Target Role (e.g. React Engineer)"
              aria-label="Resume variant target role"
              className="ap-field bg-white"
            />
            <input
              type="text"
              value={skills}
              onChange={(e) => setSkills(e.target.value)}
              placeholder="Matching skills (comma-separated)"
              aria-label="Resume variant skills"
              className="ap-field bg-white sm:col-span-2"
            />
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <input
                type="file"
                accept=".pdf,.doc,.docx,.txt"
                aria-label="Resume variant file"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="min-w-0 flex-1 text-xs text-nav file:mr-2.5 file:rounded-full file:border-0 file:bg-peach file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-link"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-nav">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="rounded border-line accent-link"
                />
                Default
              </label>
              <button
                type="submit"
                disabled={uploading || !file}
                className="ap-btn ap-btn-sm ap-btn-primary"
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                Upload
              </button>
            </div>
          </form>

          {resumes.length === 0 ? (
            <p className="text-xs text-muted">No extra variants yet — your main resume above is used.</p>
          ) : (
            <div className="divide-y divide-line rounded-[18px] ring-1 ring-line">
              {resumes.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-ink">{r.label}</span>
                      {r.isDefault && (
                        <span className="rounded-full bg-ok px-2 py-0.5 text-xs font-semibold text-ok-ink">
                          Default
                        </span>
                      )}
                      <span className="truncate text-xs text-muted">{r.filename}</span>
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
                      className="rounded-full bg-bad p-2 text-bad-ink hover:opacity-90"
                      aria-label={`Delete resume variant ${r.label}`}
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
        <div className="ap-card space-y-4 p-5">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <FolderGit2 className="h-4 w-4 text-nav" /> Projects &amp; GitHub Links
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Matching projects are linked into drafted emails based on job stack tags.
            </p>
          </div>

          <form onSubmit={handleAddProject} className="grid gap-2.5 rounded-[18px] bg-well p-3.5 ring-1 ring-line sm:grid-cols-2">
            <input
              type="text"
              required
              value={projName}
              onChange={(e) => setProjName(e.target.value)}
              placeholder="Project Name *"
              aria-label="Project name"
              className="ap-field bg-white"
            />
            <input
              type="url"
              required
              value={projUrl}
              onChange={(e) => setProjUrl(e.target.value)}
              placeholder="https://github.com/you/project *"
              aria-label="Project URL"
              className="ap-field bg-white"
            />
            <input
              type="text"
              value={projDesc}
              onChange={(e) => setProjDesc(e.target.value)}
              placeholder="1-line outcome or description"
              aria-label="Project description"
              className="ap-field bg-white"
            />
            <input
              type="text"
              value={projTags}
              onChange={(e) => setProjTags(e.target.value)}
              placeholder="Tags (react, typescript, node.js)"
              aria-label="Project tags"
              className="ap-field bg-white"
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
            <div className="divide-y divide-line rounded-[18px] ring-1 ring-line">
              {projects.map((p) => (
                <div key={p.id} className="flex flex-wrap items-start justify-between gap-2 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-ink">{p.name}</span>
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
                      >
                        <span className="max-w-[200px] truncate">{p.url}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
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
                    className="rounded-full bg-bad p-2 text-bad-ink hover:opacity-90"
                    aria-label={`Delete project ${p.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
