import type { CSSProperties, Ref } from 'react';

const STACK_FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Inter, sans-serif";
const BRAND = '#204887';
const BRAND_LIGHT = '#5E93E8';

interface StackLogoProps {
  className?: string;
  /** Splash only: gives every part its own class so it can be drawn in order. */
  animated?: boolean;
  ref?: Ref<SVGSVGElement>;
}

/** The A mark above the word APPLYPILOT. The splash and the sign-in page both use this drawing. */
export function ApplyPilotStackLockup({ className = '', animated = false, ref }: StackLogoProps) {
  return (
    <svg ref={ref} viewBox="0 0 128 80" className={className} fill="none" role="img" aria-label="ApplyPilot">
      <path
        className={animated ? 'ap-splash-a' : undefined}
        d="M47 51 L64 11.5 L81 51"
        pathLength={1}
        stroke={BRAND}
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        className={animated ? 'ap-splash-b' : undefined}
        d="M53.5 38.8 Q64 33.4 74.5 38.8"
        pathLength={1}
        stroke={BRAND_LIGHT}
        strokeWidth="2.7"
        strokeLinecap="round"
      />
      <circle cx="64" cy="11.5" r="2.1" fill={BRAND} />
      <text
        x="64"
        y="70"
        textAnchor="middle"
        fill={BRAND}
        fontSize="9.4"
        fontWeight="600"
        letterSpacing="2.9"
        fontFamily={STACK_FONT}
      >
        {animated
          ? 'APPLYPILOT'.split('').map((letter, i) => (
              <tspan key={i} style={{ '--i': i } as CSSProperties}>
                {letter}
              </tspan>
            ))
          : 'APPLYPILOT'}
      </text>
    </svg>
  );
}

/** Square app icon with the A mark. */
export function BrandMark({ size = 38 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" className="shrink-0">
      <rect width="64" height="64" rx="20" fill={BRAND} />
      <path d="M0 20A20 20 0 0 1 20 0h24a20 20 0 0 1 20 20v8C42 20 22 20 0 28z" fill="#fff" opacity=".18" />
      <g transform="translate(3.5 3.5) scale(.89)">
        <path
          d="M17.5 49.5 L32 14.5 L46.5 49.5"
          stroke="#fff"
          strokeWidth="4.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M23 37.8 Q32 32.8 41 37.8" stroke="#A9CBFF" strokeWidth="4" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function BrandLockup({ size = 38 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandMark size={size} />
      <span className="ap-word">ApplyPilot</span>
    </span>
  );
}
