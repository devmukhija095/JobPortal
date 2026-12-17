interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'cobalt' | 'light';
  className?: string;
}

export const APPLYPILOT_STACK_VIEW_W = 128;
export const APPLYPILOT_STACK_VIEW_H = 80;
export const APPLYPILOT_MARK_CX = 64;
export const APPLYPILOT_MARK_CY = 31.5;
export const APPLYPILOT_MARK_R = 20.2;
export const APPLYPILOT_CHEVRON_D = 'M47 51 L64 11.5 L81 51';
export const APPLYPILOT_ARC_D = 'M53.5 38.8 Q64 33.4 74.5 38.8';

export function BrandMark({
  size = 'md',
  variant = 'cobalt',
  className = '',
}: BrandMarkProps) {
  const boxCls =
    size === 'sm'
      ? 'h-8 w-8 rounded-lg'
      : size === 'lg'
        ? 'h-12 w-12 rounded-2xl'
        : size === 'xl'
          ? 'h-16 w-16 rounded-[20px]'
          : 'h-9 w-9 rounded-xl';

  const svgCls =
    size === 'sm'
      ? 'h-5 w-5'
      : size === 'lg'
        ? 'h-7 w-7'
        : size === 'xl'
          ? 'h-10 w-10'
          : 'h-5 w-5';

  const isCobalt = variant === 'cobalt';

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden shadow-sm ${boxCls} ${
        isCobalt
          ? 'bg-gradient-to-br from-[#2b5aa6] via-[#204887] to-[#132c58] ring-1 ring-white/15'
          : 'bg-white ring-1 ring-[#204887]/15'
      } ${className}`}
    >
      <svg viewBox="0 0 64 64" className={svgCls} fill="none" aria-hidden="true">
        <path
          d="M17.5 49.5 L32 14.5 L46.5 49.5"
          stroke={isCobalt ? '#ffffff' : '#204887'}
          strokeWidth="3.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M23 37.8 Q32 32.8 41 37.8"
          stroke={isCobalt ? '#85b2f9' : '#2b5aa6'}
          strokeWidth="3.4"
          strokeLinecap="round"
        />
        <circle cx="32" cy="14.5" r="2.8" fill={isCobalt ? '#ffffff' : '#204887'} />
      </svg>
    </div>
  );
}

/** Stacked Graviton-style architectural A + wide-tracked APPLYPILOT lockup. */
export function ApplyPilotStackLockup({
  tone = 'dark',
  className = '',
}: {
  tone?: 'dark' | 'light';
  className?: string;
}) {
  const isDark = tone === 'dark';
  const primary = isDark ? '#ffffff' : '#204887';
  const accent = isDark ? '#85b2f9' : '#2b5aa6';

  return (
    <svg
      viewBox="0 0 128 80"
      className={className}
      fill="none"
      aria-label="ApplyPilot"
    >
      <path
        d={APPLYPILOT_CHEVRON_D}
        stroke={primary}
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={APPLYPILOT_ARC_D}
        stroke={accent}
        strokeWidth="2.7"
        strokeLinecap="round"
      />
      <circle cx="64" cy="11.5" r="2.1" fill={primary} />
      <text
        x="64"
        y="70"
        textAnchor="middle"
        fill={primary}
        fontSize="9.4"
        fontWeight="600"
        letterSpacing="2.9"
        fontFamily="system-ui, -apple-system, 'Segoe UI', Roboto, Inter, sans-serif"
      >
        APPLYPILOT
      </text>
    </svg>
  );
}

interface BrandLockupProps {
  tone?: 'dark' | 'light';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function BrandLockup({ tone = 'light', size = 'md', className = '' }: BrandLockupProps) {
  const isDark = tone === 'dark';
  const markSize = size === 'sm' ? 'sm' : size === 'lg' ? 'lg' : 'md';
  const textCls =
    size === 'sm'
      ? 'text-[14px]'
      : size === 'lg'
        ? 'text-xl'
        : 'text-[16px]';

  return (
    <div className={`inline-flex items-center gap-2.5 ${className}`}>
      <BrandMark size={markSize} variant={isDark ? 'light' : 'cobalt'} />
      <span
        data-app-header-wordmark
        className={`font-bold tracking-[0.16em] uppercase ${textCls} ${
          isDark ? 'text-white' : 'text-[#204887]'
        }`}
      >
        APPLYPILOT
      </span>
    </div>
  );
}
