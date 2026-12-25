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
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-[7px] px-2 py-0.5 text-[11.5px] font-semibold leading-tight ${statusChipClasses(resolvedTone)} ${className}`}
    >
      {label ?? meta.label}
    </span>
  );
}
