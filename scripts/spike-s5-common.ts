// Spike S5 (PLAN M0), throwaway. Shared by the two curator trial runs and the resolution script.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { curatorOutputSchema } from '../curator/schema.js';

// The main checkout holds .env and .private/, also when this runs in a worktree
export const root = dirname(
  execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim(),
);
export const curatorDir = join(root, '.private', 'curator');
export const model = 'claude-opus-5-6';
export const effort = 'medium';
export const maxOutputTokens = 32_000;

export const prompt = readFileSync(new URL('../curator/prompt.md', import.meta.url), 'utf8');

/** The brief names its own audience values, so a run needs no configuration file. */
export function readBrief(path: string) {
  const text = readFileSync(path, 'utf8');
  const line = (label: string) => new RegExp(`^${label}: (.+)$`, 'm').exec(text)?.[1] ?? '';
  const slugs = [...line('Audience values').matchAll(/`([a-z0-9-]+)`/g)]
    .map(([, slug = '']) => slug)
    .filter((slug) => slug !== 'us');
  if (!slugs.length) throw new Error(`${path} has no "Audience values:" line`);
  if (!/^[A-Z]{2}\b/.test(line('Region'))) {
    throw new Error(`${path}: set "Region:" to a two-letter country code before a run`);
  }
  if (/^## Questions/m.test(text)) {
    throw new Error(`${path}: answer the questions, then delete the "## Questions" section before a run`);
  }
  return { text, schema: curatorOutputSchema(slugs.map((slug) => ({ slug }))) };
}

export function runArgs(runtime: string, defaults: Record<string, string>) {
  const { values } = parseArgs({
    options: Object.fromEntries(
      Object.entries({ brief: join(curatorDir, 'brief-trial.md'), out: '', ...defaults }).map(
        ([name, value]) => [name, { type: 'string' as const, default: value }],
      ),
    ),
  });
  const args = values as Record<string, string>;
  // A limit that is not a number would reach the API as null, which lifts the spending cap
  for (const name of Object.keys(defaults)) {
    if (!(Number(args[name]) > 0)) throw new Error(`--${name} must be a number above 0`);
  }
  const path = resolve(args.brief ?? '');
  const brief = readBrief(path);
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
  const out = resolve(args.out || join(curatorDir, 'runs', `${runtime}-${basename(path, '.md')}-${stamp}`));
  if (existsSync(join(out, 'output.json'))) throw new Error(`${out} already holds a run`);
  mkdirSync(out, { recursive: true, mode: 0o700 });
  return { args, brief, out };
}

export const save = (dir: string, name: string, content: string) =>
  writeFileSync(join(dir, name), content, { mode: 0o600 });

/** Saves the run and prints counts only: picks are private. */
export function finishRun(
  out: string,
  brief: ReturnType<typeof readBrief>,
  output: string,
  meta: Record<string, unknown>,
) {
  save(out, 'output.json', output);
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    json = undefined;
  }
  const parsed = brief.schema.safeParse(json);
  const summary = {
    ...meta,
    briefSha256: createHash('sha256').update(brief.text).digest('hex'),
    parsed: parsed.success,
    picks: parsed.success ? parsed.data.picks.length : null,
    issues: parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.code}`),
  };
  save(out, 'meta.json', JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  console.log(`saved: ${out}`);
  if (!parsed.success) process.exitCode = 1;
}
