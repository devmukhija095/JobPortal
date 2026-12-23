import type { PlatformName } from '../types';

const PLATFORM_STYLE: Record<PlatformName, { mono: string; bg: string; ring: string }> = {
  linkedin: { mono: 'in', bg: 'bg-[#0A66C2] text-white', ring: 'ring-[#0A66C2]/20' },
  workatastartup: { mono: 'Y', bg: 'bg-[#C2410C] text-white', ring: 'ring-orange-300/60' },
  instahyre: { mono: 'Ih', bg: 'bg-[#006C4A] text-white', ring: 'ring-emerald-300/60' },
  wellfound: { mono: 'W:', bg: 'bg-[#1A1B21] text-white', ring: 'ring-slate-300' },
  cutshort: { mono: 'Cs', bg: 'bg-[#4B1C00] text-white', ring: 'ring-amber-300/50' },
  weekday: { mono: 'Wd', bg: 'bg-[#1E3A8A] text-white', ring: 'ring-blue-300/60' },
  internshala: { mono: 'Is', bg: 'bg-[#EFF0FF] text-[#00236F]', ring: 'ring-[#00236F]/20' },
  naukri: { mono: 'N', bg: 'bg-[#EFF0FF] text-[#00236F]', ring: 'ring-[#00236F]/20' },
  indeed: { mono: 'i', bg: 'bg-[#00236F] text-white', ring: 'ring-blue-300/60' },
  iimjobs: { mono: 'IIM', bg: 'bg-[#991B1B] text-white', ring: 'ring-rose-300/60' },
  foundit: { mono: 'f', bg: 'bg-[#1E3A8A] text-white', ring: 'ring-indigo-300/60' },
  hirist: { mono: 'H', bg: 'bg-[#95491C] text-white', ring: 'ring-amber-300/60' },
  glassdoor: { mono: 'Gd', bg: 'bg-[#006C4A] text-white', ring: 'ring-emerald-300/60' },
  company_ats: { mono: 'ATS', bg: 'bg-[#00236F] text-white', ring: 'ring-blue-300/60' },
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
