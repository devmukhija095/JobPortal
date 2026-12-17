import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AgentConfigView, AgentProviderId, AgentProviderMeta } from '../types';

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
    defaultModel: 'claude-sonnet-4-20250514',
    defaultBaseUrl: 'https://api.anthropic.com/v1/messages',
    requiresKey: true,
    keyHint: 'sk-ant-...',
    description: 'Use your Anthropic Claude API key for intelligent form reasoning and portal navigation.',
  },
  {
    id: 'antigravity',
    name: 'Antigravity / Gemini',
    defaultModel: 'gemini-2.5-flash',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    requiresKey: true,
    keyHint: 'AIza... or custom Antigravity endpoint key',
    description: 'Use your Gemini / Antigravity API key (or custom compatible proxy URL).',
  },
  {
    id: 'cursor',
    name: 'Cursor / OpenAI-Compatible',
    defaultModel: 'gpt-4o-mini',
    defaultBaseUrl: 'https://api.openai.com/v1/chat/completions',
    requiresKey: true,
    keyHint: 'Bearer API key + compatible Base URL',
    description: 'Connect any Cursor-compatible, OpenRouter, or custom OpenAI-format agent endpoint.',
  },
  {
    id: 'openai',
    name: 'OpenAI GPT',
    defaultModel: 'gpt-4o-mini',
    defaultBaseUrl: 'https://api.openai.com/v1/chat/completions',
    requiresKey: true,
    keyHint: 'sk-...',
    description: 'Use your OpenAI API key with GPT-4o / GPT-4.1 models.',
  },
  {
    id: 'custom',
    name: 'Custom Agent API',
    defaultModel: 'custom-agent',
    defaultBaseUrl: 'https://api.openai.com/v1/chat/completions',
    requiresKey: true,
    keyHint: 'API key + full OpenAI chat/completions endpoint',
    description: 'Bring any OpenAI-compatible local or cloud agent endpoint and API key.',
  },
];

export function AgentConfigModal({ open, onClose, onSaved }: AgentConfigModalProps) {
  const [providers, setProviders] = useState<AgentProviderMeta[]>(DEFAULT_PROVIDERS);
  const [config, setConfig] = useState<AgentConfigView | null>(null);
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
        setProviders(res.providers);
        setConfig(res.config);
        setProvider(res.config.provider);
        setModel(res.config.model || res.providers.find((p) => p.id === res.config.provider)?.defaultModel || '');
        setBaseUrl(
          res.config.baseUrl || res.providers.find((p) => p.id === res.config.provider)?.defaultBaseUrl || '',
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
        setTestResult({ ok: true, message: 'API key cleared. Switched to ApplyPilot Built-in Agent.' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save configuration');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#183462] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">
              <KeyRound className="h-4 w-4 text-[#85b2f9]" />
            </span>
            <div>
              <h2 className="text-sm font-bold">Bring Your Own Agent API Key (BYOK)</h2>
              <p className="text-[11px] text-blue-100/85">
                Connect Claude, Antigravity / Gemini, Cursor, OpenAI, or any OpenAI-compatible agent endpoint.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close agent settings"
            className="rounded-lg p-1 text-blue-100 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {/* Provider Grid */}
          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
              1. Select AI Agent Engine
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {providers.map((item) => {
                const active = item.id === provider;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectProvider(item.id)}
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-2 border-[#204887] bg-[#f5f9ff] shadow-xs'
                        : 'border-slate-200 bg-white hover:border-[#204887]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-slate-900">{item.name}</span>
                      {active && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#204887]" />}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-500">
                      {item.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Credentials & Model Fields */}
          {selectedMeta && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">{selectedMeta.name} Settings</span>
                {config?.hasApiKey && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                    <Sparkles className="h-3 w-3" />
                    Key saved ({config.apiKeyPreview})
                  </span>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Model ID
                  </label>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={selectedMeta.defaultModel}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#204887] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    API Base URL {selectedMeta.id === 'builtin' ? '(N/A)' : ''}
                  </label>
                  <input
                    type="text"
                    disabled={provider === 'builtin'}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={selectedMeta.defaultBaseUrl || 'Built-in'}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#204887] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
              </div>

              {selectedMeta.requiresKey && (
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    API Key ({selectedMeta.keyHint})
                  </label>
                  <div className="relative">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={
                        config?.hasApiKey
                          ? `Leave blank to keep existing key (${config.apiKeyPreview})`
                          : `Paste your ${selectedMeta.name} API key…`
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-3 pr-10 text-xs text-slate-900 focus:border-[#204887] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-[#204887]"
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>
                  Keys are AES-256-GCM encrypted at rest on your server and never returned in plaintext. Human CAPTCHA pause always stays enforced.
                </span>
              </div>
            </div>
          )}

          {testResult && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                testResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {testResult.message}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex items-center gap-2">
            {config?.hasApiKey && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleSave(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Key
              </button>
            )}
            <button
              type="button"
              disabled={testing || loading}
              onClick={() => void handleTest()}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#204887]/40 hover:text-[#204887] disabled:opacity-50"
            >
              {testing ? 'Testing…' : 'Test Connection'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200/60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleSave(false)}
              className="rounded-lg bg-[#204887] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#183462] disabled:opacity-50"
            >
              {loading ? 'Saving…' : 'Save & Activate'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
