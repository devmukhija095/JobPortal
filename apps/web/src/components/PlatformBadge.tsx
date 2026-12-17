import type { PlatformName } from '../types';

const PLATFORM_STYLE: Record<PlatformName, { mono: string; bg: string; ring: string }> = {
  linkedin: { mono: 'in', bg: 'bg-[#0A66C2] text-white', ring: 'ring-blue-200' },
  workatastartup: { mono: 'YC', bg: 'bg-[#F26522] text-white', ring: 'ring-orange-200' },
  instahyre: { mono: 'IH', bg: 'bg-[#0D9488] text-white', ring: 'ring-teal-200' },
  wellfound: { mono: 'W', bg: 'bg-[#111827] text-white', ring: 'ring-slate-300' },
  cutshort: { mono: 'CS', bg: 'bg-[#6D28D9] text-white', ring: 'ring-violet-200' },
  weekday: { mono: 'WD', bg: 'bg-[#4338CA] text-white', ring: 'ring-indigo-200' },
  internshala: { mono: 'IS', bg: 'bg-[#0284C7] text-white', ring: 'ring-sky-200' },
  naukri: { mono: 'N', bg: 'bg-[#204887] text-white', ring: 'ring-blue-200' },
  indeed: { mono: 'i', bg: 'bg-[#2557A7] text-white', ring: 'ring-blue-200' },
  iimjobs: { mono: 'IJ', bg: 'bg-[#0F766E] text-white', ring: 'ring-teal-200' },
  foundit: { mono: 'F', bg: 'bg-[#7E22CE] text-white', ring: 'ring-purple-200' },
  hirist: { mono: 'H', bg: 'bg-[#0891B2] text-white', ring: 'ring-cyan-200' },
  glassdoor: { mono: 'GD', bg: 'bg-[#0CAA41] text-white', ring: 'ring-emerald-200' },
  company_ats: { mono: 'ATS', bg: 'bg-[#334155] text-white', ring: 'ring-slate-300' },
};

interface PlatformBadgeProps {
  platform: PlatformName;
  size?: 'sm' | 'md';
}

export function PlatformBadge({ platform, size = 'md' }: PlatformBadgeProps) {
  const style = PLATFORM_STYLE[platform];
  const dims = size === 'sm' ? 'h-8 w-8 text-[11px] rounded-lg' : 'h-10 w-10 text-xs rounded-xl';

  return (
    <div
      className={`flex shrink-0 items-center justify-center font-bold tracking-tight shadow-2xs ring-1 ${style.bg} ${style.ring} ${dims}`}
    >
      {style.mono}
    </div>
  );
}
