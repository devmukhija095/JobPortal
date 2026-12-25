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
    defaultModel: 'claude-sonnet-5-6',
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
        setTestResult({ ok: true, message: 'API key cleared. Switched to ApplyPilot Built-in.' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save configuration');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F1B30]/45 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI engine settings"
        className="w-full max-w-2xl overflow-hidden rounded-[14px] border border-[#DEE5F0] bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between bg-[#183462] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-white/15">
              <KeyRound className="h-4 w-4 text-[#85B2F9]" />
            </span>
            <div>
              <h2 className="text-[14.5px] font-semibold">AI engine &amp; API key</h2>
              <p className="text-[11.5px] text-[#D3E1FA]">
                Connect Claude, Gemini, Cursor, OpenAI, or use the built-in engine.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI engine settings"
            className="rounded-[8px] p-1 text-[#D3E1FA] hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="ap-scroll max-h-[75vh] space-y-4 overflow-y-auto p-5">
          {error && (
            <div role="alert" className="rounded-[10px] border border-[#B42318]/20 bg-[#FEF3F2] px-3 py-2 text-[12px] text-[#B42318]">
              {error}
            </div>
          )}

          <div>
            <div className="mb-2 text-[12px] font-semibold text-[#45536B]">1. Select engine</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {providers.map((item) => {
                const active = item.id === provider;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectProvider(item.id)}
                    className={`rounded-[10px] border p-2.5 text-left transition-colors ${
                      active
                        ? 'border-[#204887] bg-[#EAF1FF]'
                        : 'border-[#DEE5F0] bg-white hover:bg-[#F7F9FD]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[12.5px] font-semibold text-[#0F1B30]">{item.name}</span>
                      {active && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#204887]" />}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-[#55627A]">
                      {item.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedMeta && (
            <div className="space-y-3 rounded-[12px] border border-[#DEE5F0] bg-[#F7F9FD] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-[#0F1B30]">{selectedMeta.name} settings</span>
                {config?.hasApiKey && (
                  <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#DCE8FF] px-2 py-0.5 text-[11.5px] font-semibold text-[#173566]">
                    <Sparkles className="h-3 w-3" />
                    Key saved ({config.apiKeyPreview})
                  </span>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="agent-cfg-model" className="mb-1 block text-[12px] font-semibold text-[#45536B]">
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

                <div>
                  <label htmlFor="agent-cfg-url" className="mb-1 block text-[12px] font-semibold text-[#45536B]">
                    API base URL {selectedMeta.id === 'builtin' ? '(N/A)' : ''}
                  </label>
                  <input
                    id="agent-cfg-url"
                    type="text"
                    disabled={provider === 'builtin'}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={selectedMeta.defaultBaseUrl || 'Built-in'}
                    className="ap-field disabled:bg-[#EEF2F8] disabled:text-[#55627A]"
                  />
                </div>
              </div>

              {selectedMeta.requiresKey && (
                <div>
                  <label htmlFor="agent-cfg-key" className="mb-1 block text-[12px] font-semibold text-[#45536B]">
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
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#55627A] hover:text-[#204887]"
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 text-[11.5px] text-[#55627A]">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#204887]" />
                <span>
                  Keys are AES-256-GCM encrypted at rest and never returned in full. CAPTCHA and review pauses always stay active.
                </span>
              </div>
            </div>
          )}

          {testResult && (
            <div
              className={`rounded-[10px] border px-3 py-2 text-[12px] font-medium ${
                testResult.ok
                  ? 'border-[#DCE8FF] bg-[#EAF1FF] text-[#173566]'
                  : 'border-[#B42318]/20 bg-[#FEF3F2] text-[#B42318]'
              }`}
            >
              {testResult.message}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DEE5F0] bg-[#F7F9FD] px-5 py-3">
          <div className="flex items-center gap-2">
            {config?.hasApiKey && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleSave(true)}
                className="ap-btn ap-btn-secondary border-[#B42318]/25 text-[#B42318]"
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
