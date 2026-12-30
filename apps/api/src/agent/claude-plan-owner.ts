import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * The Claude plan on this computer belongs to one person. The first account that turns it on, from this
 * computer, is its owner. Anthropic does not allow an app to use one person's plan for other users.
 */
const fileOf = (dataDir: string) => path.join(dataDir, 'claude-plan-owner.json');

export async function claudePlanOwner(dataDir: string): Promise<string | null> {
  try {
    const { userId } = JSON.parse(await fs.readFile(fileOf(dataDir), 'utf8')) as { userId?: unknown };
    return typeof userId === 'string' && userId ? userId : null;
  } catch {
    return null;
  }
}

/** True when the plan belongs to this account afterwards. */
export async function claimClaudePlan(dataDir: string, userId: string): Promise<boolean> {
  await fs.mkdir(dataDir, { recursive: true });
  try {
    await fs.writeFile(fileOf(dataDir), JSON.stringify({ userId }), { flag: 'wx' });
    return true;
  } catch {
    return (await claudePlanOwner(dataDir)) === userId;
  }
}

export async function releaseClaudePlan(dataDir: string, userId: string): Promise<void> {
  if ((await claudePlanOwner(dataDir)) === userId) await fs.rm(fileOf(dataDir), { force: true });
}

/** The request was made in a browser on this computer, not from the network or through a web host. */
export function isFromThisComputer(req: {
  socket: { remoteAddress?: string };
  headers: Record<string, string | string[] | undefined>;
}): boolean {
  const local = /^(?:::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/;
  if (!local.test(req.socket.remoteAddress ?? '')) return false;
  if (req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin) return true;
  try {
    return /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(origin).hostname);
  } catch {
    return false;
  }
}
