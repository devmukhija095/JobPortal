import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EvalProfilePreset } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function loadEvalProfiles(): EvalProfilePreset[] {
  const raw = fs.readFileSync(path.join(__dirname, 'candidates.json'), 'utf8');
  return JSON.parse(raw) as EvalProfilePreset[];
}

export function getEvalProfileMap(): Map<string, EvalProfilePreset> {
  return new Map(loadEvalProfiles().map((p) => [p.id, p]));
}
