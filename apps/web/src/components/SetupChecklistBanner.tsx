import { Check, FileText, Mail, ShieldCheck } from 'lucide-react';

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
  smtpConfigured,
  linkedInSessionSaved,
  onGoResume,
  onGoEmailSettings,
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
    {
      id: 'email',
      label: 'Connect email',
      detail: smtpConfigured ? 'Connected & encrypted' : 'Gmail or SMTP app password',
      done: smtpConfigured,
      cta: smtpConfigured ? 'Edit' : 'Connect',
      icon: Mail,
      onClick: onGoEmailSettings,
    },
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
            <h2 className="text-[14px] font-semibold text-[#0F1B30]">
              Finish setup · {completedCount} of {steps.length} done
            </h2>
            <div className="hidden items-center gap-1 sm:flex" aria-hidden="true">
              {steps.map((s) => (
                <span
                  key={s.id}
                  className={`h-1.5 w-6 rounded-full ${s.done ? 'bg-[#204887]' : 'bg-[#DEE5F0]'}`}
                />
              ))}
            </div>
          </div>
          <p className="mt-0.5 text-[12px] text-[#55627A]">
            Complete these 3 steps once to run job scanning, email outreach, and reply tracking.
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
        {steps.map((step, idx) => {
          const Icon = step.icon;
          return (
            <button
              key={step.id}
              type="button"
              onClick={step.onClick}
              className={`group flex items-center justify-between gap-2.5 rounded-[10px] border p-2.5 text-left transition-colors ${
                step.done
                  ? 'border-[#DCE8FF] bg-[#F1F5FC] hover:bg-[#EAF1FF]'
                  : 'border-[#DEE5F0] bg-white hover:border-[#C6D0E0] hover:bg-[#F7F9FD]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-semibold ${
                    step.done
                      ? 'bg-[#DCE8FF] text-[#173566]'
                      : 'border border-[#C6D0E0] bg-white text-[#0F1B30]'
                  }`}
                >
                  {step.done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#0F1B30]">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-[#55627A]" />
                    <span className="truncate">{step.label}</span>
                  </div>
                  <div className="truncate text-[11.5px] text-[#55627A]">{step.detail}</div>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-[7px] px-2 py-1 text-[11.5px] font-semibold ${
                  step.done
                    ? 'bg-white text-[#173566] border border-[#DEE5F0]'
                    : 'bg-[#204887] text-white group-hover:bg-[#173566]'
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
