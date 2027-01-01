import { PLATFORM_IDS, type PlatformName } from '../types.js';

export type CrewCommand =
  | { kind: 'help' }
  | { kind: 'status' }
  | { kind: 'stop' }
  | { kind: 'report'; reportId: string }
  | { kind: 'profile'; target: PlatformName | 'all' }
  | { kind: 'apply'; target: PlatformName | 'all'; limit: number };

export interface CommandCatalogEntry {
  command: string;
  usage: string;
  description: string;
  kind: CrewCommand['kind'];
}

export const COMMAND_CATALOG: CommandCatalogEntry[] = [
  { command: '/help', usage: '/help', description: 'Show all commands and per-platform shortcuts', kind: 'help' },
  { command: '/profile', usage: '/profile <platform|all>', description: 'Update profile from your uploaded resume on one platform or all connected platforms (asks before overwriting conflicts)', kind: 'profile' },
  { command: '/apply', usage: '/apply <platform|all> [count]', description: 'Search matching jobs, fill applications, pause before final Submit, and save a company/role report', kind: 'apply' },
  { command: '/status', usage: '/status', description: 'Check live command progress, active platform, and completed count', kind: 'status' },
  { command: '/report', usage: '/report [latest|id]', description: 'View saved report listing every company, role, platform, and status', kind: 'report' },
  { command: '/stop', usage: '/stop (or /end)', description: 'Immediately stop the running command and save a partial report', kind: 'stop' },
];

const PLATFORM_ALIASES: Record<string, PlatformName> = {
  linkedin: 'linkedin',
  in: 'linkedin',
  yc: 'workatastartup',
  workatastartup: 'workatastartup',
  'work at a startup': 'workatastartup',
  instahyre: 'instahyre',
  wellfound: 'wellfound',
  angellist: 'wellfound',
  cutshort: 'cutshort',
  weekday: 'weekday',
  naukri: 'naukri',
  indeed: 'indeed',
  simplyhired: 'simplyhired',
  'simply hired': 'simplyhired',
  shine: 'shine',
  timesjobs: 'timesjobs',
  'times jobs': 'timesjobs',
  dice: 'dice',
  builtin: 'builtin',
  'built in': 'builtin',
  ziprecruiter: 'ziprecruiter',
  'zip recruiter': 'ziprecruiter',
  iimjobs: 'iimjobs',
  'iim jobs': 'iimjobs',
  internshala: 'internshala',
  foundit: 'foundit',
  monster: 'foundit',
  hirist: 'hirist',
  glassdoor: 'glassdoor',
  company_ats: 'company_ats',
  ats: 'company_ats',
  'company ats': 'company_ats',
};

export function resolvePlatformAlias(raw: string): PlatformName | 'all' | null {
  const clean = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return null;
  if (clean === 'all' || clean === '*' || clean === 'all platforms') return 'all';
  if (PLATFORM_ALIASES[clean]) return PLATFORM_ALIASES[clean]!;
  const compact = clean.replace(/[\s_-]+/g, '');
  for (const [alias, id] of Object.entries(PLATFORM_ALIASES)) {
    if (alias.replace(/[\s_-]+/g, '') === compact) return id;
  }
  return PLATFORM_IDS.includes(clean as PlatformName) ? (clean as PlatformName) : null;
}

export function parseCrewCommand(raw: string, contextPlatform?: PlatformName): CrewCommand | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withoutSlash = trimmed.startsWith('/') ? trimmed.slice(1).trim() : trimmed;
  // Require leading slash for free-form chat except exact stop/end words handled upstream
  if (!trimmed.startsWith('/')) return null;

  const parts = withoutSlash.split(/\s+/).filter(Boolean);
  const head = (parts[0] ?? '').toLowerCase();
  const rest = parts.slice(1);

  if (head === 'help' || head === 'commands') return { kind: 'help' };
  if (head === 'status') return { kind: 'status' };
  if (head === 'stop' || head === 'end' || head === 'cancel') return { kind: 'stop' };
  if (head === 'report' || head === 'reports') {
    return { kind: 'report', reportId: rest[0]?.trim() || 'latest' };
  }

  if (head === 'profile' || head === 'update-profile') {
    const targetRaw = rest.join(' ').trim();
    if (!targetRaw) {
      return contextPlatform ? { kind: 'profile', target: contextPlatform } : null;
    }
    const target = resolvePlatformAlias(targetRaw);
    return target ? { kind: 'profile', target } : null;
  }

  if (head === 'apply' || head === 'find-and-apply') {
    let limit = 5;
    let targetTokens = [...rest];
    const last = targetTokens.at(-1);
    if (last && /^\d+$/.test(last)) {
      limit = Math.max(1, Math.min(20, Number(last)));
      targetTokens = targetTokens.slice(0, -1);
    }
    const targetRaw = targetTokens.join(' ').trim();
    if (!targetRaw) {
      return contextPlatform ? { kind: 'apply', target: contextPlatform, limit } : null;
    }
    const target = resolvePlatformAlias(targetRaw);
    return target ? { kind: 'apply', target, limit } : null;
  }

  return null;
}

export function formatHelpText(): string {
  const lines = [
    'ApplyPilot Commands:',
    ...COMMAND_CATALOG.map((c) => `• ${c.usage} — ${c.description}`),
    '',
    'Per-platform examples:',
    '• /profile simplyhired  |  /profile naukri  |  /profile all',
    '• /apply simplyhired 5   |  /apply dice 5    |  /apply all 5',
    '• /status               |  /report          |  /stop',
  ];
  return lines.join('\n');
}
