import type { PlatformName } from '../types';

const PLATFORM_MONO: Record<PlatformName, string> = {
  linkedin: 'in',
  workatastartup: 'Y',
  instahyre: 'Ih',
  wellfound: 'W',
  cutshort: 'Cs',
  weekday: 'Wd',
  internshala: 'Is',
  naukri: 'N',
  indeed: 'in',
  iimjobs: 'IIM',
  foundit: 'f',
  hirist: 'H',
  glassdoor: 'Gd',
  company_ats: 'ATS',
};

interface PlatformBadgeProps {
  platform: PlatformName;
  size?: 'sm' | 'md';
}

export function PlatformBadge({ platform, size = 'md' }: PlatformBadgeProps) {
  const mono = PLATFORM_MONO[platform];
  const dims = size === 'sm' ? 'h-7 w-7 text-[11px] rounded-[8px]' : 'h-9 w-9 text-[12px] rounded-[10px]';

  return (
    <div
      className={`flex shrink-0 items-center justify-center bg-[#EAF1FF] font-bold tracking-tight text-[#204887] ${dims}`}
      aria-hidden="true"
    >
      {mono === 'in' && platform === 'indeed' ? 'i' : mono}
    </div>
  );
}
