import { Check, FileText, /* Mail, */ ShieldCheck } from 'lucide-react';

interface SetupChecklistBannerProps {
  hasResume: boolean;
  resumeFilename?: string;
  smtpConfigured: boolean;
  linkedInSessionSaved: boolean;
  onGoResume: () => void;
  onGoEmailSettings: () => void;
  onGoLinkedIn: () => void;
}

export function SetupChecklistBanner({
  hasResume,
  resumeFilename,
  // smtpConfigured,
  linkedInSessionSaved,
  onGoResume,
  // onGoEmailSettings,
  onGoLinkedIn,
}: SetupChecklistBannerProps) {
  const steps = [
    {
      id: 'resume',
      label: 'Upload resume',
      detail: hasResume ? resumeFilename || 'Ready to attach' : 'PDF, DOC, DOCX, or TXT',
      done: hasResume,
      cta: hasResume ? 'Update' : 'Upload',
      icon: FileText,
      onClick: onGoResume,
    },
    /* Temporarily commented out (Gmail / email settings disabled)
    {
      id: 'email',
      label: 'Connect email',
      detail: smtpConfigured ? 'Connected & encrypted' : 'Gmail or SMTP app password',
      done: smtpConfigured,
      cta: smtpConfigured ? 'Edit' : 'Connect',
      icon: Mail,
      onClick: onGoEmailSettings,
    },
    */
    {
      id: 'linkedin',
      label: 'Sign in to LinkedIn',
      detail: linkedInSessionSaved ? 'Session saved for scanning' : 'Save session once in Agent',
      done: linkedInSessionSaved,
      cta: linkedInSessionSaved ? 'Open' : 'Sign in',
      icon: ShieldCheck,
      onClick: onGoLinkedIn,
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  if (completedCount === steps.length) {
    return null;
  }

  return (
    <section className="ap-card p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink">
              Finish setup, {completedCount} of {steps.length} done
            </h2>
            <div className="hidden items-center gap-1 sm:flex" aria-hidden="true">
              {steps.map((s) => (
                <span
                  key={s.id}
                  className={`h-1.5 w-6 rounded-full ${s.done ? 'bg-pri' : 'bg-track'}`}
                />
              ))}
            </div>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            Complete these steps once to run job scanning and applying.
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-2.5 xl:grid-cols-2">
        {steps.map((step, idx) => {
          const Icon = step.icon;
          return (
            <button
              key={step.id}
              type="button"
              onClick={step.onClick}
              className={`group flex items-center justify-between gap-2.5 rounded-[16px] border p-2.5 text-left transition-colors ${
                step.done
                  ? 'border-line bg-well hover:bg-peach'
                  : 'border-line bg-white hover:border-line-strong hover:bg-well'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                    step.done
                      ? 'bg-ok text-ok-ink'
                      : 'border border-line-strong bg-white text-ink'
                  }`}
                >
                  {step.done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-muted" />
                    <span className="truncate">{step.label}</span>
                  </div>
                  <div className="truncate text-xs text-muted">{step.detail}</div>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                  step.done
                    ? 'bg-white text-ink border border-line'
                    : 'bg-pri text-on-pri group-hover:bg-pri-hover'
                }`}
              >
                {step.cta}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
