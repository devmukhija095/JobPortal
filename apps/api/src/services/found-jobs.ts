import type { AuthUser } from '../types.js';
import type { DataStoreService } from './data-store.service.js';
import type { ExistingApplicationRef, JobFitVerdict } from './job-fit.service.js';

/** Everything the person already applied to, on job sites and by email. */
export async function loadExistingApplications(
  store: DataStoreService,
  user: AuthUser,
): Promise<ExistingApplicationRef[]> {
  const [jobs, emails] = await Promise.all([
    store.listJobs(user).catch(() => []),
    store.listEmailOutreachItems(user.id).catch(() => []),
  ]);
  return [
    ...jobs
      .filter((j) => j.status === 'applied' || j.status === 'needs_confirmation')
      .map((j) => ({ jobUrl: j.jobUrl, company: j.company, title: j.title })),
    ...emails
      .filter((e) => e.status === 'sent')
      .map((e) => ({ jobUrl: e.sourceUrl, company: e.company, title: e.role })),
  ];
}

/**
 * How a found job is saved. A job that fits is ready to apply. A job the app is not sure about
 * waits as "saved" with the reason, and no run applies to it until the person adds it to the queue.
 */
export function fitToSave(
  fit: { fitVerdict?: JobFitVerdict; fitReason?: string },
  text = '',
): { status: 'queued' | 'saved'; description: string } {
  const reason = (fit.fitReason ?? '').trim();
  const note =
    fit.fitVerdict === 'not_sure'
      ? `Please check: ${reason || 'the app could not tell if this job fits you.'}`
      : fit.fitVerdict && reason
        ? `Why it fits: ${reason}`
        : '';
  return {
    status: fit.fitVerdict === 'not_sure' ? 'saved' : 'queued',
    description: [note, text.trim()].filter(Boolean).join('\n'),
  };
}
