/**
 * Searches every job site once and reports which ones stopped working.
 *
 *   npm run check:sites
 *   npm run check:sites -- --role "Product Manager" --city Mumbai --sites naukri,indeed
 *
 * Uses the same search code as the app with a temporary data folder, so no account,
 * saved sign-in or saved job of yours is touched. Exit code 1 means at least one site needs a look.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Empty values win over .env, so this never connects to the real database.
process.env.DATABASE_URL = '';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_ANON_KEY = '';

const { PLATFORM_IDS } = await import('../src/types.js');
const { DataStoreService } = await import('../src/services/data-store.service.js');
const { getPlatformAdapter } = await import('../src/services/platform-registry.js');
const { PlaywrightRunnerService } = await import('../src/services/playwright-runner.service.js');

type PlatformId = (typeof PLATFORM_IDS)[number];

const AT_THE_SAME_TIME = 4;
const TIMEOUT_MS = 90_000;

function argument(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? (process.argv[at + 1] ?? fallback) : fallback;
}

const customRole = process.argv.includes('--role');
const role = argument('role', 'Software Engineer');
const city = argument('city', 'Bengaluru');
const queriesToRun: Array<{ role: string; city: string }> = customRole
  ? [{ role, city }]
  : [
      { role, city },
      { role: 'Frontend Developer Fresher', city: 'Pune' },
    ];
const wanted = argument('sites', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const sites = PLATFORM_IDS.filter(
  (id) => getPlatformAdapter(id).supportsSearch && (wanted.length === 0 || wanted.includes(id)),
);
if (sites.length === 0) {
  console.error(`No such site. Choose from: ${PLATFORM_IDS.join(', ')}`);
  process.exit(2);
}

interface SiteResult {
  id: PlatformId;
  state: 'OK' | 'NONE MATCHED' | 'PROBLEM';
  detail: string;
}

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-check-sites-'));
const store = new DataStoreService({ dataDir });
const runner = new PlaywrightRunnerService(store);
const user = { id: 'check-sites', email: 'check-sites@example.com', accessToken: '' };

async function checkSite(id: PlatformId, qRole: string, qCity: string): Promise<SiteResult> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      runner.searchPortalJobs(user, id, { query: qRole, location: qCity, maxResults: 10 }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('No answer within 90 seconds')), TIMEOUT_MS);
      }),
    ]);
    if (result.jobs.length > 0) {
      const first = result.jobs[0]!;
      return { id, state: 'OK', detail: `${result.jobs.length} jobs, first: ${first.title} at ${first.company}` };
    }
    return { id, state: result.blocked === 'no_jobs' ? 'NONE MATCHED' : 'PROBLEM', detail: result.message };
  } catch (err) {
    return { id, state: 'PROBLEM', detail: err instanceof Error ? err.message.split('\n')[0]! : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

const allResults: SiteResult[] = [];
for (const q of queriesToRun) {
  console.log(`\nSearching ${sites.length} site(s) for "${q.role}" in ${q.city}...\n`);
  const results: SiteResult[] = [];
  const waiting = [...sites];
  await Promise.all(
    Array.from({ length: AT_THE_SAME_TIME }, async () => {
      for (let id = waiting.shift(); id; id = waiting.shift()) {
        const result = await checkSite(id, q.role, q.city);
        results.push(result);
        console.log(`${result.state.padEnd(13)}${getPlatformAdapter(id).name.padEnd(24)}${result.detail}`);
      }
    }),
  );
  allResults.push(...results);
  const qProblems = results.filter((r) => r.state === 'PROBLEM');
  console.log(
    `\n${results.length - qProblems.length} of ${results.length} sites answered for "${q.role}" in ${q.city}.` +
      (qProblems.length ? ` Needs a look: ${qProblems.map((r) => r.id).join(', ')}` : ''),
  );
}

await runner.closeAll();
await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);

const problems = allResults.filter((r) => r.state === 'PROBLEM');
process.exit(problems.length ? 1 : 0);
