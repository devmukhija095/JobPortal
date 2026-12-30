import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AgentConfigView, AgentProviderId, AgentProviderMeta, ClaudePlanStatus } from '../types';

const PLAN_STEPS = [
  { title: 'Install Claude Code', command: 'irm https://claude.ai/install.ps1 | iex', done: (p: ClaudePlanStatus) => p.installed },
  { title: 'Sign in with your Claude account', command: '& "$HOME\\.local\\bin\\claude.exe" auth login --claudeai', done: (p: ClaudePlanStatus) => p.signedIn },
];

interface AgentConfigModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: (config: AgentConfigView) => void;
}

const DEFAULT_PROVIDERS: AgentProviderMeta[] = [
  {
    id: 'builtin',
    name: 'ApplyPilot Built-in',
    defaultModel: 'applypilot-dom-v1',
    defaultBaseUrl: '',
    requiresKey: false,
    keyHint: 'No API key required',
    description: 'Zero-latency deterministic DOM & profile automation engine built into ApplyPilot.',
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-5-6',
    defaultBaseUrl: 'https://api.anthropic.com/v1/messages',
    requiresKey: true,
    keyHint: 'sk-ant-...',
    description: 'Step-by-step Claude browser tool loop with code-enforced safety checks.',
  },
  {
    id: 'openai',
    name: 'OpenAI-Compatible',
    defaultModel: 'gpt-4o-mini',
    defaultBaseUrl: 'https://api.openai.com/v1/chat/completions',
    requiresKey: true,
    keyHint: 'Bearer API key + compatible Base URL',
    description: 'Works with OpenAI, OpenRouter, Groq, or any OpenAI chat/completions endpoint.',
  },
];

function normalizeProviderId(id: AgentProviderId): AgentProviderId {
  return id === 'cursor' || id === 'custom' || id === 'antigravity' ? 'openai' : id;
}

export function AgentConfigModal({ open, onClose, onSaved }: AgentConfigModalProps) {
  const [providers, setProviders] = useState<AgentProviderMeta[]>(DEFAULT_PROVIDERS);
  const [config, setConfig] = useState<AgentConfigView | null>(null);
  const [plan, setPlan] = useState<ClaudePlanStatus | null>(null);
  const [provider, setProvider] = useState<AgentProviderId>('builtin');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setTestResult(null);
    setApiKey('');
    setLoading(true);
    api
      .agentGetConfig()
      .then((res) => {
        const normalized = normalizeProviderId(res.config.provider);
        const own = res.claudePlan?.available ? res.claudePlan : null;
        setPlan(own);
        setProviders(res.providers.filter((p) => p.id !== 'claude_code' || own || normalized === 'claude_code'));
        setConfig(res.config);
        setProvider(normalized);
        setModel(res.config.model || res.providers.find((p) => p.id === normalized)?.defaultModel || '');
        setBaseUrl(
          res.config.baseUrl || res.providers.find((p) => p.id === normalized)?.defaultBaseUrl || '',
        );
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load agent configuration');
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const selectedMeta = providers.find((p) => p.id === provider);

  const handleSelectProvider = (nextId: AgentProviderId) => {
    setProvider(nextId);
    setTestResult(null);
    setError('');
    const meta = providers.find((p) => p.id === nextId);
    if (meta) {
      setModel(meta.defaultModel);
      setBaseUrl(meta.defaultBaseUrl);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setError('');
    setTestResult(null);
    try {
      const res = await api.agentTestConfig({
        provider,
        model: model.trim(),
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      setTestResult({ ok: res.ok, message: res.message });
      if (provider === 'claude_code') setPlan((await api.agentGetConfig()).claudePlan ?? null);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (clearKey = false) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.agentSaveConfig({
        provider: clearKey ? 'builtin' : provider,
        model: model.trim(),
        baseUrl: baseUrl.trim(),
        apiKey: clearKey ? undefined : apiKey.trim() || undefined,
        clearKey,
      });
      setConfig(res.config);
      setApiKey('');
      onSaved?.(res.config);
      if (!clearKey) {
        onClose();
      } else {
        setProvider('builtin');
        setModel('applypilot-dom-v1');
        setBaseUrl('');
        setTestResult({ ok: true, message: 'API key cleared. Switched to ApplyPilot Built-in.' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save configuration');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center ap-veil p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI engine settings"
        className="ap-sheet w-full max-w-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-peach">
              <KeyRound className="h-4 w-4 text-link" />
            </span>
            <div>
              <h2 className="text-base font-semibold">AI engine</h2>
              <p className="text-xs text-muted">
                Choose how the agent thinks: your own Claude plan, the built-in rules, or an API key.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI engine settings"
            className="ap-round"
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

          <div>
            <div className="mb-2 text-xs font-semibold text-nav">1. Select engine</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {providers.map((item) => {
                const active = item.id === provider;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectProvider(item.id)}
                    className={`rounded-[16px] border p-2.5 text-left transition-colors ${
                      active
                        ? 'border-pri-line bg-peach'
                        : 'border-line bg-white hover:bg-well'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-ink">{item.name}</span>
                      {active && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-nav" />}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-snug text-muted">
                      {item.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedMeta && (
            <div className="space-y-3 rounded-[18px] border border-line bg-well p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">{selectedMeta.name} settings</span>
                {config?.hasApiKey && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-ok px-2 py-0.5 text-xs font-semibold text-ok-ink">
                    <Sparkles className="h-3 w-3" />
                    Key saved ({config.apiKeyPreview})
                  </span>
                )}
              </div>

              {provider === 'claude_code' && (
                <div className="space-y-2.5 text-sm">
                  {plan?.signedIn ? (
                    <p className="rounded-[14px] bg-ok px-3 py-2 font-medium text-ok-ink">
                      {plan.usesKey ? 'Signed in with an API key: every use costs money there.' : 'Signed in. No key and no extra bill.'}
                    </p>
                  ) : (
                    <>
                      <p className="text-nav">
                        Do this once on this computer. Open PowerShell, run each line, then press Test connection.
                      </p>
                      <ol className="space-y-2">
                        {PLAN_STEPS.map((step, i) => (
                          <li key={step.command} className="rounded-[14px] border border-line bg-white p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-ink">
                                {i + 1}. {step.title}
                              </span>
                              {plan && step.done(plan) && <CheckCircle2 aria-label="Done" className="h-4 w-4 shrink-0 text-ok-ink" />}
                            </div>
                            <code className="mt-1 block select-all break-all rounded-[10px] bg-well px-2 py-1.5">{step.command}</code>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                  <p className="text-muted">
                    Needs a paid Claude plan. The agent uses the limits of that plan, and only you can use it. Pages it works on
                    and your profile are sent to Claude.
                  </p>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="agent-cfg-model" className="mb-1 block text-xs font-semibold text-nav">
                    Model ID
                  </label>
                  <input
                    id="agent-cfg-model"
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={selectedMeta.defaultModel}
                    className="ap-field"
                  />
                </div>

                {provider !== 'claude_code' && <div>
                  <label htmlFor="agent-cfg-url" className="mb-1 block text-xs font-semibold text-nav">
                    API base URL {selectedMeta.id === 'builtin' ? '(N/A)' : ''}
                  </label>
                  <input
                    id="agent-cfg-url"
                    type="text"
                    disabled={provider === 'builtin'}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={selectedMeta.defaultBaseUrl || 'Built-in'}
                    className="ap-field disabled:bg-soft disabled:text-muted"
                  />
                </div>}
              </div>

              {selectedMeta.requiresKey && (
                <div>
                  <label htmlFor="agent-cfg-key" className="mb-1 block text-xs font-semibold text-nav">
                    API key ({selectedMeta.keyHint})
                  </label>
                  <div className="relative">
                    <input
                      id="agent-cfg-key"
                      type={showKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={
                        config?.hasApiKey
                          ? `Leave blank to keep existing key (${config.apiKeyPreview})`
                          : `Paste your ${selectedMeta.name} API key…`
                      }
                      className="ap-field pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-link"
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 text-xs text-muted">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-nav" />
                <span>
                  {provider === 'claude_code'
                    ? 'ApplyPilot never sees your Claude sign-in. Robot checks, saving and sending still wait for you.'
                    : 'Keys are AES-256-GCM encrypted at rest and never returned in full. CAPTCHA and review pauses always stay active.'}
                </span>
              </div>
            </div>
          )}

          {testResult && (
            <div
              className={`rounded-[16px] border px-3 py-2 text-xs font-medium ${
                testResult.ok
                  ? 'border-line bg-peach text-link'
                  : 'border-bad-ink/20 bg-bad text-bad-ink'
              }`}
            >
              {testResult.message}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-well px-5 py-3">
          <div className="flex items-center gap-2">
            {config?.hasApiKey && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleSave(true)}
                className="ap-btn ap-btn-secondary border-bad-ink/25 text-bad-ink"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear key
              </button>
            )}
            <button
              type="button"
              disabled={testing || loading}
              onClick={() => void handleTest()}
              className="ap-btn ap-btn-secondary"
            >
              {testing ? 'Testing…' : 'Test connection'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="ap-btn ap-btn-secondary">
              Cancel
            </button>
            <button type="button" disabled={loading} onClick={() => void handleSave(false)} className="ap-btn ap-btn-primary">
              {loading ? 'Saving…' : 'Save & activate'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
