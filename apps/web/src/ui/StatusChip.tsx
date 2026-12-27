import { getStatusMeta, statusChipClasses, type StatusTone } from '../lib/status';

interface StatusChipProps {
  status: string;
  label?: string;
  tone?: StatusTone;
  className?: string;
}

export function StatusChip({ status, label, tone, className = '' }: StatusChipProps) {
  const meta = getStatusMeta(status);
  const resolvedTone = tone ?? meta.tone;
  return (
    <span
      className={`ap-chip ${statusChipClasses(resolvedTone)} ${className}`}
    >
      {label ?? meta.label}
    </span>
  );
}
