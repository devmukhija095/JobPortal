import type { AgentPlanStep, JobStatus } from '../types';

/** The five steps every application goes through, in the words used across the app. */
export const RUN_STEPS = [
  'Open the page',
  'Fill your details',
  'Ask what is missing',
  'You check it',
  'Send, with proof',
] as const;

/** Which step (1 to 5) a job is on. 6 means every step is done, 0 means it is not running. */
export function currentRunStep(status: JobStatus): number {
  switch (status) {
    case 'saved':
    case 'queued':
    case 'waiting_login':
      return 1;
    case 'applying':
    case 'waiting_captcha':
      return 2;
    case 'waiting_review':
      return 4;
    case 'needs_confirmation':
      return 5;
    case 'applied':
      return 6;
    default:
      return 0;
  }
}

/** The step of the agent's own plan it is on, counted from 1. 0 means it has not started. */
export function currentPlanStep(plan: Array<Pick<AgentPlanStep, 'status'>>): number {
  const open = plan.findIndex((s) => s.status === 'in_progress' || s.status === 'paused' || s.status === 'failed');
  if (open >= 0) return open + 1;
  const done = plan.filter((s) => s.status === 'done').length;
  return done > 0 ? done + 1 : 0;
}

/** Arcs of a ring split into equal parts, drawn in a 200 by 200 box from the top. */
export function ringArcs(parts: number, radius: number, gapDegrees: number): string[] {
  const at = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return `${(100 + radius * Math.cos(rad)).toFixed(2)} ${(100 + radius * Math.sin(rad)).toFixed(2)}`;
  };
  const step = 360 / parts;
  return Array.from({ length: parts }, (_, i) => {
    const from = -90 + i * step + gapDegrees / 2;
    const to = -90 + (i + 1) * step - gapDegrees / 2;
    return `M${at(from)}A${radius} ${radius} 0 0 1 ${at(to)}`;
  });
}
