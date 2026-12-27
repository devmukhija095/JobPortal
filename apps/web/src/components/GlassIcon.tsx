import { useId, type ReactNode } from 'react';

export type GlassIconKind = 'plane' | 'chat' | 'ask' | 'calendar' | 'phone' | 'mail' | 'check' | 'globe';
export type GlassIconHue = 'sky' | 'mint' | 'coral' | 'sun';

/** Light, middle and shade of each colour. One light source from the top left. */
const HUES: Record<GlassIconHue, [string, string, string]> = {
  sky: ['#B9D6FF', '#4F86DA', '#2F5FAE'],
  mint: ['#A9EBCB', '#3FAE82', '#23805C'],
  coral: ['#FFC3B0', '#EE7758', '#BE4B30'],
  sun: ['#FFE0A6', '#F0A63C', '#B87413'],
};

const W = 'rgba(255,255,255,.92)';
const BUBBLE = 'M15 6h18a9 9 0 0 1 9 9v8a9 9 0 0 1-9 9H24l-9 8v-8a9 9 0 0 1-9-9v-8a9 9 0 0 1 9-9z';
const BUBBLE_SHINE = 'M15 6h18a9 9 0 0 1 9 9v2H6v-2a9 9 0 0 1 9-9z';
const DISC_SHINE = 'M6.5 23a17.5 17.5 0 0 1 35 0c-10-5-25-5-35 0z';

function shape(kind: GlassIconKind, fill: string, light: string, shade: string): ReactNode {
  switch (kind) {
    case 'plane':
      return (
        <>
          <path d="M5 21L43 6 31 40 21 28z" fill={fill} />
          <path d="M43 6L21 28v11l5.5-6z" fill={shade} />
          <path d="M5 21L43 6 21 28z" fill="#fff" opacity=".28" />
        </>
      );
    case 'chat':
      return (
        <>
          <path d={BUBBLE} fill={fill} />
          <path d={BUBBLE_SHINE} fill="#fff" opacity=".22" />
          <circle cx="16" cy="20" r="2.6" fill={W} />
          <circle cx="24" cy="20" r="2.6" fill={W} />
          <circle cx="32" cy="20" r="2.6" fill={W} />
        </>
      );
    case 'ask':
      return (
        <>
          <path d={BUBBLE} fill={fill} />
          <path d={BUBBLE_SHINE} fill="#fff" opacity=".22" />
          <path
            d="M20 16a4 4 0 1 1 5.6 3.7c-1.1.5-1.6 1.1-1.6 2.3"
            fill="none"
            stroke={W}
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <circle cx="24" cy="26.6" r="1.8" fill={W} />
        </>
      );
    case 'calendar':
      return (
        <>
          <rect x="7" y="9" width="34" height="31" rx="8" fill={fill} />
          <path d="M7 19v-2a8 8 0 0 1 8-8h18a8 8 0 0 1 8 8v2z" fill={shade} />
          <path d="M15 6v7M33 6v7" stroke={light} strokeWidth="3.4" strokeLinecap="round" />
          <path
            d="M17 29l5 5 9-9"
            fill="none"
            stroke={W}
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'phone':
      return (
        <g transform="rotate(12 24 23)">
          <rect x="13" y="4" width="22" height="37" rx="6" fill={fill} />
          <rect x="16" y="9" width="16" height="24" rx="2.5" fill={W} opacity=".85" />
          <circle cx="24" cy="37" r="1.8" fill={W} />
        </g>
      );
    case 'mail':
      return (
        <>
          <rect x="5" y="10" width="38" height="28" rx="7" fill={fill} />
          <path
            d="M8 14l16 13 16-13"
            fill="none"
            stroke={W}
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M5 17a7 7 0 0 1 7-7h24a7 7 0 0 1 7 7L24 29z" fill="#fff" opacity=".2" />
        </>
      );
    case 'check':
      return (
        <>
          <circle cx="24" cy="23" r="17.5" fill={fill} />
          <path d={DISC_SHINE} fill="#fff" opacity=".24" />
          <path
            d="M16 23.5l6 6 11-12"
            fill="none"
            stroke={W}
            strokeWidth="3.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      );
    case 'globe':
      return (
        <>
          <circle cx="24" cy="23" r="17.5" fill={fill} />
          <path
            d="M6.5 23h35M24 5.5c9 8 9 27 0 35M24 5.5c-9 8-9 27 0 35"
            fill="none"
            stroke={W}
            strokeWidth="2.4"
            opacity=".9"
          />
          <path d={DISC_SHINE} fill="#fff" opacity=".24" />
        </>
      );
  }
}

interface GlassIconProps {
  kind: GlassIconKind;
  hue: GlassIconHue;
  size?: number;
}

export function GlassIcon({ kind, hue, size = 44 }: GlassIconProps) {
  const id = useId();
  const [light, middle, shade] = HUES[hue];
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2=".7" y2="1">
          <stop offset="0" stopColor={light} />
          <stop offset="1" stopColor={middle} />
        </linearGradient>
      </defs>
      <ellipse cx="24" cy="44.5" rx="12" ry="2" fill={shade} opacity=".28" />
      {shape(kind, `url(#${id})`, light, shade)}
    </svg>
  );
}
