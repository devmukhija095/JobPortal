import { ArrowRight, CheckCircle2, FileText, Mail, ShieldCheck, Sparkles } from 'lucide-react';
import { formatHourLabel, getCountdownToHour } from '../lib/ui-format';

interface SetupChecklistBannerProps {
  hasResume: boolean;
  resumeFilename?: string;
  smtpConfigured: boolean;
  linkedInSessionSaved: boolean;
  automationEnabled: boolean;
  scanStartHour?: number;
  scanStartMinute?: number;
  scanEndHour?: number;
  scanEndMinute?: number;
  timeZone?: string;
  onGoResume: () => void;
  onGoEmailSettings: () => void;
  onGoLinkedIn: () => void;
  onGoSchedule?: () => void;
  onEnableAutopilot: () => void;
  enabling?: boolean;
}

export function SetupChecklistBanner({
  hasResume,
  resumeFilename,
  smtpConfigured,
  linkedInSessionSaved,
  automationEnabled,
  scanStartHour = 4,
  scanStartMinute = 0,
  scanEndHour = 7,
  scanEndMinute = 0,
  timeZone = 'Asia/Kolkata',
  onGoResume,
  onGoEmailSettings,
  onGoLinkedIn,
  onGoSchedule,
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
      detail: smtpConfigured ? 'Connected & encrypted' : 'Pick Gmail + paste App Password',
      done: smtpConfigured,
      cta: smtpConfigured ? 'Edit' : 'Connect',
      icon: Mail,
      onClick: onGoEmailSettings,
    },
    {
      id: 'linkedin',
      label: 'Sign In to LinkedIn',
      detail: linkedInSessionSaved ? 'Session saved for daily scan' : 'Save session once in Studio',
      done: linkedInSessionSaved,
      cta: linkedInSessionSaved ? 'Open' : 'Sign In',
      icon: ShieldCheck,
      onClick: onGoLinkedIn,
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const allReady = completedCount === steps.length;

  // Compact live armed strip when all 3 steps are ready AND autopilot is enabled
  if (allReady && automationEnabled) {
    const countdown = getCountdownToHour(scanStartHour, timeZone, scanStartMinute);
    return (
      <section className="ap-card flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E6FAF1] px-2.5 py-1 text-[11px] font-bold text-[#006C4A] ring-1 ring-[#006C4A]/15">
            <CheckCircle2 className="h-3.5 w-3.5" />
            3/3 Ready
          </span>
          <div className="hidden items-center gap-1 sm:flex">
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-1.5 w-6 rounded-full bg-[#006C4A]" />
            ))}
          </div>
          <span className="text-xs font-bold text-[#1A1B21]">3 of 3 ready · Autopilot Armed</span>
          <span className="text-xs text-[#444651] tabular-nums">
            Next scan: {formatHourLabel(scanStartHour, scanStartMinute)} · {countdown}
          </span>
        </div>
        {onGoSchedule && (
          <button
            type="button"
            onClick={onGoSchedule}
            className="ap-press inline-flex items-center gap-1 rounded-full bg-[#EFF0FF] px-3 py-1.5 text-[11px] font-bold text-[#00236F] hover:bg-[#E1E4FF]"
          >
            <span>Configure Schedule</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="ap-card overflow-hidden p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EFF0FF] text-[#00236F]">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-[#1A1B21]">
                {allReady
                  ? '3 of 3 ready · Turn on daily autopilot'
                  : `Quick Setup · ${completedCount} of ${steps.length} complete`}
              </h2>
              <div className="hidden items-center gap-1 sm:flex">
                {steps.map((s) => (
                  <span
                    key={s.id}
                    className={`h-1.5 w-5 rounded-full ${s.done ? 'bg-[#006C4A]' : 'bg-[#E1E1EF]'}`}
                  />
                ))}
              </div>
            </div>
            <p className="text-xs text-[#444651]">
              {allReady
                ? `Everything is connected. Arm daily autopilot to scan at ${formatHourLabel(scanStartHour, scanStartMinute)} and apply at ${formatHourLabel(scanEndHour, scanEndMinute)}.`
                : 'Complete these 3 steps once to unlock automated discovery, email outreach, and reply tracking.'}
            </p>
          </div>
        </div>

        {allReady && !automationEnabled && (
          <button
            type="button"
            disabled={enabling}
            onClick={onEnableAutopilot}
            className="ap-press inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#006C4A] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#00553A] disabled:opacity-60"
          >
            <span>Turn On Autopilot</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {!allReady && (
        <div className="mt-3.5 grid gap-2.5 sm:grid-cols-3">
          {steps.map((step, idx) => {
            const Icon = step.icon;
            return (
              <button
                key={step.id}
                type="button"
                onClick={step.onClick}
                className={`group flex items-center justify-between gap-3 rounded-xl p-3 text-left ring-1 transition-all ${
                  step.done
                    ? 'bg-[#E6FAF1]/65 ring-[#006C4A]/20 hover:bg-[#E6FAF1]'
                    : 'bg-[#F4F3FA]/80 ring-[#E1E1EF] hover:bg-[#EFF0FF]/80 hover:ring-[#00236F]/30'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                      step.done
                        ? 'bg-[#006C4A] text-white'
                        : 'bg-white text-[#1A1B21] ring-1 ring-[#E1E1EF]'
                    }`}
                  >
                    {step.done ? <CheckCircle2 className="h-3.5 w-3.5" /> : idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#1A1B21]">
                      <Icon className="h-3 w-3 shrink-0 text-[#757682]" />
                      <span className="truncate">{step.label}</span>
                    </div>
                    <div className="truncate text-[11px] text-[#444651]">{step.detail}</div>
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${
                    step.done
                      ? 'bg-white text-[#006C4A]'
                      : 'bg-[#00236F] text-white group-hover:bg-[#1E3A8A]'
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
