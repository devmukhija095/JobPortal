import { BookOpenCheck, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { AgentTrainedAnswer } from '../types';

interface AgentTrainingModalProps {
  open: boolean;
  onClose: () => void;
  onCountChange?: (count: number) => void;
  defaultNoticePeriod?: string;
}

const STARTER_PRESETS = [
  { label: 'Work Authorization -> Yes', pattern: 'authorized to work', answer: 'Yes', category: 'preset' },
  { label: 'Visa Sponsorship -> No', pattern: 'sponsorship', answer: 'No', category: 'preset' },
  { label: 'Willing to Relocate -> Yes', pattern: 'relocate', answer: 'Yes', category: 'preset' },
  { label: 'Commute to Office -> Yes', pattern: 'commute', answer: 'Yes', category: 'preset' },
  { label: 'Shift / Full-Time -> Full-time', pattern: 'employment type, shift', answer: 'Full-time', category: 'preset' },
];

export function AgentTrainingModal({
  open,
  onClose,
  onCountChange,
  defaultNoticePeriod,
}: AgentTrainingModalProps) {
  const [rules, setRules] = useState<AgentTrainedAnswer[]>([]);
  const [pattern, setPattern] = useState('');
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadRules = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.agentListTraining();
      setRules(res.rules);
      onCountChange?.(res.rules.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load trained Q&A rules');
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    if (open) {
      void loadRules();
    }
  }, [open, loadRules]);

  if (!open) return null;

  const handleSaveRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!pattern.trim() || !answer.trim()) return;
    setSaving(true);
    setError('');
    try {
      await api.agentSaveTraining({
        questionPattern: pattern.trim(),
        answer: answer.trim(),
        category: 'custom',
      });
      setPattern('');
      setAnswer('');
      await loadRules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save training rule');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPreset = async (presetPattern: string, presetAnswer: string) => {
    setSaving(true);
    setError('');
    try {
      await api.agentSaveTraining({
        questionPattern: presetPattern,
        answer: presetAnswer,
        category: 'preset',
      });
      await loadRules();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add preset rule');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.agentDeleteTraining(id);
      const next = rules.filter((r) => r.id !== id);
      setRules(next);
      onCountChange?.(next.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove rule');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#204887]/20 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 bg-[#204887] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">
              <BookOpenCheck className="h-4 w-4 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-bold">Train ApplyPilot Agent (Q&amp;A Memory)</h2>
              <p className="text-[11px] text-[#c4daff]">
                Pre-train recurring screener answers — agent fills matching fields/radios, clicks Next, and auto-learns paused answers.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white"
            aria-label="Close Train Agent modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="rounded-xl border border-[#204887]/15 bg-[#f5f9ff] p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#204887]">
              <Sparkles className="h-3.5 w-3.5" />
              <span>One-Click Portal Presets</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STARTER_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={saving}
                  onClick={() => void handleAddPreset(p.pattern, p.answer)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#204887]/20 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#204887] transition hover:bg-[#204887] hover:text-white disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" />
                  <span>{p.label}</span>
                </button>
              ))}
              {defaultNoticePeriod && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleAddPreset('earliest join, joining', defaultNoticePeriod)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#204887]/20 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#204887] transition hover:bg-[#204887] hover:text-white disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" />
                  <span>Joining Time -&gt; {defaultNoticePeriod}</span>
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveRule} className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                When Question / Field Contains
              </label>
              <input
                type="text"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="e.g. relocate, night shift, gender"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#204887] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-5">
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Auto-Fill / Select Answer
              </label>
              <input
                type="text"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="e.g. Yes, Male, Immediately"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#204887] focus:outline-none"
              />
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                disabled={saving || !pattern.trim() || !answer.trim()}
                className="w-full rounded-lg bg-[#204887] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#19386b] disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Train Rule'}
              </button>
            </div>
          </form>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Saved Agent Rules ({rules.length})</span>
              <span className="text-[11px] font-normal text-slate-400">
                Tip: In chat you can also type <code className="rounded bg-slate-100 px-1 py-0.5 text-[#204887]">train: sponsorship -&gt; No</code>
              </span>
            </div>

            {loading ? (
              <p className="py-4 text-center text-xs text-slate-400">Loading saved training rules…</p>
            ) : rules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
                No custom Q&amp;A rules trained yet. Add one above or answer any paused question in the browser — I&apos;ll learn it automatically when you click Continue!
              </div>
            ) : (
              <div className="space-y-2">
                {rules.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold text-slate-900">
                          &ldquo;{r.questionPattern}&rdquo;
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            r.category === 'learned'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {r.category}
                        </span>
                        {r.hitCount > 0 && (
                          <span className="text-[10px] text-slate-400">Used {r.hitCount}×</span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-[#204887]">
                        → {r.answer}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(r.id)}
                      className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      title="Delete rule"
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
    </div>
  );
}
