import type { JobStatus } from '../types';

export type StatusTone = 'needs' | 'done' | 'neutral' | 'error';

export interface StatusMeta {
  label: string;
  tone: StatusTone;
}

export const JOB_STATUS_META: Record<JobStatus, StatusMeta> = {
  saved: { label: 'Saved', tone: 'neutral' },
  queued: { label: 'Queued', tone: 'neutral' },
  applying: { label: 'Applying', tone: 'neutral' },
  waiting_captcha: { label: 'Solve the CAPTCHA', tone: 'needs' },
  waiting_login: { label: 'Sign in', tone: 'needs' },
  waiting_review: { label: 'Ready to check', tone: 'needs' },
  needs_confirmation: { label: 'Did it go through?', tone: 'needs' },
  applied: { label: 'Applied', tone: 'done' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'error' },
};

export const EMAIL_STATUS_META: Record<string, StatusMeta> = {
  draft: { label: 'Draft', tone: 'needs' },
  approved: { label: 'Approved', tone: 'neutral' },
  sending: { label: 'Sending', tone: 'neutral' },
  sent: { label: 'Sent', tone: 'done' },
  applied: { label: 'Applied', tone: 'done' },
  completed: { label: 'Completed', tone: 'done' },
  contacted: { label: 'Contacted', tone: 'done' },
  replied: { label: 'Replied', tone: 'done' },
  bounced: { label: 'Bounced', tone: 'error' },
  failed: { label: 'Failed', tone: 'error' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  paused: { label: 'Paused', tone: 'needs' },
  deferred_cap: { label: 'Daily cap', tone: 'neutral' },
  low_match: { label: 'Low match', tone: 'neutral' },
  new: { label: 'New', tone: 'needs' },
  scanning: { label: 'Scanning', tone: 'neutral' },
  applying: { label: 'Applying', tone: 'neutral' },
  phone_only: { label: 'Phone lead', tone: 'neutral' },
  needs_confirmation: { label: 'Did it go through?', tone: 'needs' },
};

export function statusChipClasses(tone: StatusTone): string {
  switch (tone) {
    case 'needs':
      return 'bg-[#204887] text-white';
    case 'done':
      return 'bg-[#DCE8FF] text-[#173566]';
    case 'error':
      return 'bg-[#FEF3F2] text-[#B42318] border border-[#B42318]/20';
    default:
      return 'bg-[#EEF2F8] text-[#55627A]';
  }
}

export function getStatusMeta(status: string): StatusMeta {
  if (status in JOB_STATUS_META) {
    return JOB_STATUS_META[status as JobStatus];
  }
  if (status in EMAIL_STATUS_META) {
    return EMAIL_STATUS_META[status]!;
  }
  return { label: status.replace(/_/g, ' '), tone: 'neutral' };
}
