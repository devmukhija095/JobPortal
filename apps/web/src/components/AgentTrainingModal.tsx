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
    <div className="fixed inset-0 z-50 flex items-center justify-center ap-veil p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Trained Q&A answers"
        className="ap-sheet w-full max-w-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-peach">
              <BookOpenCheck className="h-4 w-4 text-link" />
            </div>
            <div>
              <h2 className="text-base font-semibold">Trained answers (Q&amp;A memory)</h2>
              <p className="text-xs text-muted">
                Save recurring answers so the agent fills them accurately instead of asking again.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ap-round"
            aria-label="Close trained answers modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="ap-scroll max-h-[75vh] space-y-4 overflow-y-auto p-5">
          {error && (
            <div role="alert" className="rounded-[16px] border border-bad-ink/20 bg-bad px-3 py-2 text-xs text-bad-ink">
              {error}
            </div>
          )}

          <div className="rounded-[18px] border border-line bg-peach p-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Sparkles className="h-3.5 w-3.5 text-nav" />
              <span>Quick presets</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STARTER_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={saving}
                  onClick={() => void handleAddPreset(p.pattern, p.answer)}
                  className="ap-btn ap-btn-sm ap-btn-secondary"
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
                  className="ap-btn ap-btn-sm ap-btn-secondary"
                >
                  <Plus className="h-3 w-3" />
                  <span>Joining time -&gt; {defaultNoticePeriod}</span>
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveRule} className="grid grid-cols-1 gap-2.5 rounded-[18px] border border-line bg-well p-3 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label htmlFor="train-pattern" className="mb-1 block text-xs font-semibold text-nav">
                When question contains
              </label>
              <input
                id="train-pattern"
                type="text"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="e.g. relocate, night shift, gender"
                className="ap-field"
              />
            </div>
            <div className="sm:col-span-5">
              <label htmlFor="train-answer" className="mb-1 block text-xs font-semibold text-nav">
                Answer
              </label>
              <input
                id="train-answer"
                type="text"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="e.g. Yes, Male, Immediately"
                className="ap-field"
              />
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                disabled={saving || !pattern.trim() || !answer.trim()}
                className="ap-btn ap-btn-primary w-full"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-ink">
              <span>Saved answers ({rules.length})</span>
              <span className="text-xs font-normal text-muted">
                Tip: in chat type <code className="rounded bg-soft px-1 py-0.5 text-ink">train: sponsorship -&gt; No</code>
              </span>
            </div>

            {loading ? (
              <p className="py-4 text-center text-xs text-muted">Loading saved answers…</p>
            ) : rules.length === 0 ? (
              <div className="rounded-[16px] border border-dashed border-line-strong px-4 py-6 text-center text-xs text-muted">
                No custom answers saved yet. Add one above or answer a paused question in the Agent.
              </div>
            ) : (
              <div className="space-y-2">
                {rules.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-3 rounded-[16px] border border-line bg-white px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-semibold text-ink">
                          &ldquo;{r.questionPattern}&rdquo;
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-xs font-semibold capitalize ${
                            r.category === 'learned'
                              ? 'bg-ok text-ok-ink'
                              : 'bg-soft text-muted'
                          }`}
                        >
                          {r.category}
                        </span>
                        {r.hitCount > 0 && (
                          <span className="text-xs text-muted">Used {r.hitCount}×</span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-link">
                        → {r.answer}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(r.id)}
                      className="rounded-full p-2.5 text-muted hover:bg-bad hover:text-bad-ink"
                      aria-label={`Delete rule ${r.questionPattern}`}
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
