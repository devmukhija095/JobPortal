import type { CSSProperties } from 'react';
import { ringArcs, RUN_STEPS } from '../lib/run-steps';

interface StepRingProps {
  /** Step in progress, counted from 1. Steps before it are drawn as done. */
  current: number;
  parts?: number;
  big?: string;
  caption?: string;
  small?: boolean;
}

export function StepRing({ current, parts = 5, big, caption, small = false }: StepRingProps) {
  const shown = Math.min(Math.max(current, 0), parts);
  return (
    <div className={`ap-ring ${small ? 'ap-ring-sm' : ''}`}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        {ringArcs(parts, 82, 15).map((d, i) => {
          const done = i + 1 < current;
          const tone = done ? `ok ${i >= 2 ? 'late' : ''}` : i + 1 === current ? 'now' : '';
          return <path key={d} d={d} pathLength={1} className={tone} style={{ '--i': i } as CSSProperties} />;
        })}
      </svg>
      <div>
        <span className="ap-ring-n">{big ?? shown}</span>
        {!small && <span>{caption ?? `Step ${shown} of ${parts}`}</span>}
      </div>
    </div>
  );
}

export interface StepListItem {
  label: string;
  note?: string;
}

interface StepListProps {
  current: number;
  /** Text at the right of the step in progress. */
  currentNote?: string;
  items?: StepListItem[];
}

export function StepList({ current, currentNote, items }: StepListProps) {
  const rows: StepListItem[] = items ?? RUN_STEPS.map((label) => ({ label }));
  return (
    <ol className="ap-steps">
      {rows.map((row, i) => {
        const done = i + 1 < current;
        const now = i + 1 === current;
        const note = row.note ?? (now ? currentNote : done && !items ? 'Done' : undefined);
        return (
          <li key={row.label} className={done ? 'ok' : now ? 'now' : ''} aria-current={now ? 'step' : undefined}>
            <i aria-hidden="true" />
            <span>{row.label}</span>
            {note && <em>{note}</em>}
          </li>
        );
      })}
    </ol>
  );
}
