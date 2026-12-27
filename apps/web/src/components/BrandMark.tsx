import { useId, type CSSProperties, type Ref } from 'react';

const BRAND_INK = '#1B2B45';

/**
 * The word ApplyPilot, one drawn shape per letter (Plus Jakarta Sans ExtraBold, SIL Open Font
 * License), so it looks the same everywhere without loading a second font.
 * Size: 100 units per em, baseline at y = 0, from x = 1 to 483.
 */
const WORD_LETTERS = [
  'M1.1 0L26.3 -74.5L46.9 -74.5L72.1 0L55.2 0L50.2 -15.2L22.9 -15.2L17.9 0ZM27.2 -28.7L45.9 -28.7L34.5 -63.9L38.7 -63.9Z',
  'M75.2 20L75.2 -54.6L89.2 -54.6L89.2 -44.2L87.9 -47.2Q90.6 -51.3 95.3 -53.6Q99.9 -55.8 105.9 -55.8Q113.7 -55.8 120 -52Q126.3 -48.2 130 -41.8Q133.7 -35.3 133.7 -27.3Q133.7 -19.4 130.1 -12.9Q126.4 -6.4 120.1 -2.6Q113.8 1.2 105.8 1.2Q100.2 1.2 95.5 -0.9Q90.7 -2.9 87.8 -6.9L90.2 -10L90.2 20ZM104 -12.3Q108.2 -12.3 111.4 -14.2Q114.6 -16.1 116.4 -19.5Q118.2 -22.9 118.2 -27.3Q118.2 -31.7 116.4 -35.1Q114.6 -38.4 111.4 -40.4Q108.2 -42.3 104 -42.3Q100 -42.3 96.9 -40.4Q93.7 -38.5 92 -35.1Q90.2 -31.7 90.2 -27.3Q90.2 -22.9 92 -19.5Q93.7 -16.1 96.9 -14.2Q100 -12.3 104 -12.3Z',
  'M139 20L139 -54.6L153 -54.6L153 -44.2L151.7 -47.2Q154.4 -51.3 159.1 -53.6Q163.7 -55.8 169.7 -55.8Q177.5 -55.8 183.8 -52Q190.1 -48.2 193.8 -41.8Q197.5 -35.3 197.5 -27.3Q197.5 -19.4 193.8 -12.9Q190.2 -6.4 183.9 -2.6Q177.6 1.2 169.6 1.2Q164 1.2 159.3 -0.9Q154.5 -2.9 151.6 -6.9L154 -10L154 20ZM167.8 -12.3Q172 -12.3 175.2 -14.2Q178.4 -16.1 180.2 -19.5Q182 -22.9 182 -27.3Q182 -31.7 180.2 -35.1Q178.4 -38.4 175.2 -40.4Q172 -42.3 167.8 -42.3Q163.8 -42.3 160.7 -40.4Q157.5 -38.5 155.8 -35.1Q154 -31.7 154 -27.3Q154 -22.9 155.8 -19.5Q157.5 -16.1 160.7 -14.2Q163.8 -12.3 167.8 -12.3Z',
  'M202.8 0L202.8 -75.7L217.8 -75.7L217.8 0Z',
  'M233.8 22Q231.4 22 229.2 21.6Q226.9 21.2 225.2 20.3L225.2 8Q226.6 8.4 228.5 8.7Q230.4 9 232 9Q236.4 9 238.3 7Q240.2 4.9 241.4 2.3L245.1 -6.2L244.9 6.3L220.9 -54.6L237 -54.6L252.9 -11.3L246.9 -11.3L262.8 -54.6L278.9 -54.6L255.5 5.1Q253.3 10.7 250.1 14.5Q246.9 18.3 242.9 20.2Q238.8 22 233.8 22Z',
  'M283.1 0L283.1 -74.5L311.7 -74.5Q319.4 -74.5 325.4 -71.8Q331.3 -69.1 334.7 -63.8Q338.1 -58.5 338.1 -50.7Q338.1 -43.1 334.6 -37.8Q331.2 -32.5 325.3 -29.8Q319.3 -27 311.7 -27L298.6 -27L298.6 0ZM298.6 -40.5L311.8 -40.5Q315.1 -40.5 317.5 -41.8Q319.9 -43.1 321.3 -45.4Q322.6 -47.7 322.6 -50.7Q322.6 -53.8 321.3 -56.1Q319.9 -58.4 317.5 -59.7Q315.1 -61 311.8 -61L298.6 -61Z',
  'M343.4 0L343.4 -54.6L358.4 -54.6L358.4 0ZM343.4 -59.5L343.4 -74.5L358.4 -74.5L358.4 -59.5Z',
  'M365.9 0L365.9 -75.7L380.9 -75.7L380.9 0Z',
  'M415.5 1.2Q407.4 1.2 400.8 -2.5Q394.1 -6.2 390.1 -12.7Q386.2 -19.1 386.2 -27.3Q386.2 -35.6 390.1 -42Q394.1 -48.4 400.8 -52.1Q407.4 -55.8 415.5 -55.8Q423.6 -55.8 430.2 -52.1Q436.8 -48.4 440.8 -42Q444.7 -35.6 444.7 -27.3Q444.7 -19.1 440.8 -12.7Q436.8 -6.2 430.2 -2.5Q423.6 1.2 415.5 1.2ZM415.5 -12.3Q419.6 -12.3 422.6 -14.2Q425.7 -16.1 427.4 -19.5Q429.2 -22.9 429.2 -27.3Q429.2 -31.7 427.4 -35.1Q425.7 -38.4 422.6 -40.4Q419.6 -42.3 415.5 -42.3Q411.4 -42.3 408.3 -40.4Q405.2 -38.4 403.4 -35.1Q401.7 -31.7 401.7 -27.3Q401.7 -22.9 403.4 -19.5Q405.2 -16.1 408.3 -14.2Q411.4 -12.3 415.5 -12.3Z',
  'M475.3 0.6Q465.4 0.6 459.9 -4.8Q454.5 -10.1 454.5 -19.7L454.5 -41.6L445.3 -41.6L445.3 -54.6L445.8 -54.6Q450 -54.6 452.3 -56.7Q454.5 -58.8 454.5 -63L454.5 -67L469.5 -67L469.5 -54.6L482.3 -54.6L482.3 -41.6L469.5 -41.6L469.5 -20.7Q469.5 -17.9 470.5 -16.1Q471.5 -14.2 473.6 -13.3Q475.7 -12.4 478.8 -12.4Q479.5 -12.4 480.4 -12.5Q481.3 -12.6 482.3 -12.7L482.3 0Q480.8 0.2 478.9 0.4Q477 0.6 475.3 0.6Z',
];

/**
 * The Horizon badge on a 64 x 64 grid: a cockpit horizon dial, navy sky over coral ground,
 * with a white A flying across it. Keep the icon in index.html and apps/extension in step with it.
 */
function HorizonBadge({ animated = false }: { animated?: boolean }) {
  // Every copy needs its own ids: a gradient inside a hidden copy does not paint the others.
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const sky = `hz-sky-${id}`;
  const ground = `hz-ground-${id}`;
  const shine = `hz-shine-${id}`;
  const dial = `hz-dial-${id}`;
  return (
    <>
      <defs>
        <linearGradient id={sky} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="64">
          <stop offset="0" stopColor="#3F74C9" />
          <stop offset="1" stopColor="#17376D" />
        </linearGradient>
        <linearGradient id={ground} gradientUnits="userSpaceOnUse" x1="0" y1="33" x2="0" y2="64">
          <stop offset="0" stopColor="#FFB49E" />
          <stop offset="1" stopColor="#EE6A4B" />
        </linearGradient>
        <linearGradient id={shine} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={dial}>
          <circle cx="32" cy="32" r="26.5" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${dial})`}>
        {/* The sky stops just under the horizon so no navy line shows around the coral. */}
        <path d={animated ? 'M0 0H64V64H0Z' : 'M0 0H64V34L0 48Z'} fill={`url(#${sky})`} />
        <path
          className={animated ? 'ap-splash-ground' : undefined}
          d="M0 47L64 33V64H0Z"
          fill={`url(#${ground})`}
        />
        <ellipse cx="32" cy="14" rx="26" ry="15" fill={`url(#${shine})`} />
      </g>
      <path
        className={animated ? 'ap-splash-a' : undefined}
        d="M16.5 45.5L32 18L47.5 45.5"
        pathLength={1}
        stroke="#fff"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  );
}

interface StackLogoProps {
  className?: string;
  /** Splash only: gives every part its own class so it can appear in order. */
  animated?: boolean;
  ref?: Ref<SVGSVGElement>;
}

/** The badge above the word ApplyPilot. The splash and the sign-in page both use this drawing. */
export function ApplyPilotStackLockup({ className = '', animated = false, ref }: StackLogoProps) {
  return (
    <svg ref={ref} viewBox="0 0 128 80" className={className} fill="none" role="img" aria-label="ApplyPilot">
      <g transform="translate(34.4 -4.1) scale(.925)">
        <g className={animated ? 'ap-splash-badge' : undefined}>
          <HorizonBadge animated={animated} />
        </g>
      </g>
      <g transform="translate(11.7 74) scale(.216)" fill={BRAND_INK}>
        {WORD_LETTERS.map((d, i) => (
          <path
            key={i}
            d={d}
            className={animated ? 'ap-splash-letter' : undefined}
            style={animated ? ({ '--i': i } as CSSProperties) : undefined}
          />
        ))}
      </g>
    </svg>
  );
}

/** The round badge on its own. */
export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="5.5 5.5 53 53" fill="none" aria-hidden="true" className="shrink-0">
      <HorizonBadge />
    </svg>
  );
}

/** Badge and name side by side, for the side menu and the phone header. */
export function BrandLockup({ size = 36 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandMark size={size} />
      <svg height={size * 0.72} viewBox="1 -98 482 120" fill={BRAND_INK} aria-hidden="true" className="shrink-0">
        {WORD_LETTERS.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </svg>
    </span>
  );
}
