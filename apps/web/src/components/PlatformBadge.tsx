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
  simplyhired: 'SH',
  shine: 'Sn',
  timesjobs: 'TJ',
  dice: 'Dc',
  builtin: 'BI',
  ziprecruiter: 'ZR',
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

  return (
    <div
      className={`ap-mono ap-mono-plain ${size === 'sm' ? 'ap-mono-sm' : ''} ${mono.length > 2 ? '!text-xs' : ''}`}
      aria-hidden="true"
    >
      {mono === 'in' && platform === 'indeed' ? 'i' : mono}
    </div>
  );
}
