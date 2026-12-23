import { ArrowRight, CheckCircle2, FileText, Mail, ShieldCheck, Sparkles } from 'lucide-react';

interface SetupChecklistBannerProps {
  hasResume: boolean;
  resumeFilename?: string;
  smtpConfigured: boolean;
  linkedInSessionSaved: boolean;
  automationEnabled: boolean;
  onGoResume: () => void;
  onGoEmailSettings: () => void;
  onGoLinkedIn: () => void;
  onEnableAutopilot: () => void;
  enabling?: boolean;
}

export function SetupChecklistBanner({
  hasResume,
  resumeFilename,
  smtpConfigured,
  linkedInSessionSaved,
  automationEnabled,
  onGoResume,
  onGoEmailSettings,
  onGoLinkedIn,
  onEnableAutopilot,
  enabling,
}: SetupChecklistBannerProps) {
  const steps = [
    {
      id: 'resume',
      label: 'Upload Resume',
      detail: hasResume ? resumeFilename || 'Ready to attach' : 'PDF, DOC, DOCX, or TXT',
      done: hasResume,
      cta: hasResume ? 'Update' : 'Upload',
      icon: FileText,
      onClick: onGoResume,
    },
    {
      id: 'email',
      label: 'Connect Email',
      detail: smtpConfigured ? 'SMTP connected & encrypted' : 'Pick Gmail + paste App Password',
      done: smtpConfigured,
      cta: smtpConfigured ? 'Edit' : 'Connect',
      icon: Mail,
      onClick: onGoEmailSettings,
    },
    {
      id: 'linkedin',
      label: 'Sign In to LinkedIn',
      detail: linkedInSessionSaved ? 'Cookies saved for 4 AM scan' : 'Save session once in Studio',
      done: linkedInSessionSaved,
      cta: linkedInSessionSaved ? 'Open' : 'Sign In',
      icon: ShieldCheck,
      onClick: onGoLinkedIn,
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const allReady = completedCount === steps.length;

  // Hide completely once everything is configured AND autopilot is already turned on
  if (allReady && automationEnabled) return null;

  return (
    <section className="ap-card overflow-hidden p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#eef4ff] text-[#204887]">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              {allReady
                ? 'Ready for 4:00 AM Autopilot'
                : `Quick Setup · ${completedCount} of ${steps.length} complete`}
            </h2>
            <p className="text-xs text-slate-500">
              {allReady
                ? 'Everything is connected. Turn on daily autopilot to scan posts at 4 AM and apply after 7 AM.'
                : 'Finish these 3 steps once — then ApplyPilot can find jobs, send emails, and track replies.'}
            </p>
          </div>
        </div>

        {allReady && !automationEnabled && (
          <button
            type="button"
            disabled={enabling}
            onClick={onEnableAutopilot}
            className="ap-press inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60"
          >
            <span>Turn On 4 AM Autopilot</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {!allReady && (
        <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
          {steps.map((step, idx) => {
            const Icon = step.icon;
            return (
              <button
                key={step.id}
                type="button"
                onClick={step.onClick}
                className={`group flex items-center justify-between gap-3 rounded-2xl p-3.5 text-left ring-1 transition-all ${
                  step.done
                    ? 'bg-emerald-50/60 ring-emerald-200/80 hover:bg-emerald-50'
                    : 'bg-slate-50/80 ring-slate-200/80 hover:bg-[#eef4ff]/70 hover:ring-[#204887]/30'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-bold ${
                      step.done
                        ? 'bg-emerald-600 text-white'
                        : 'bg-white text-slate-700 ring-1 ring-slate-200'
                    }`}
                  >
                    {step.done ? <CheckCircle2 className="h-4 w-4" /> : idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <Icon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="truncate">{step.label}</span>
                    </div>
                    <div className="truncate text-[11px] text-slate-500">{step.detail}</div>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${
                    step.done
                      ? 'bg-white/80 text-emerald-700'
                      : 'bg-[#204887] text-white group-hover:bg-[#193b70]'
                  }`}
                >
                  {step.cta}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
