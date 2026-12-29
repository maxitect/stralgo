import { describe, expect, it, vi } from 'vitest';
import { changesSince, fullTier, parseChanges, plan, readsFiles } from './ci-changes.js';

const changed = (...paths: string[]) => paths.map((path) => ({ status: 'M', path }));
const nothing = { server_types: false, web_types: false, lint: false, server_build: false, web_build: false, learner: false, essentials: false };
const everything = { server_types: true, web_types: true, lint: true, server_build: true, web_build: true, learner: true, essentials: true };

describe('plan', () => {
  it('runs nothing for documents alone, with the label too', () => {
    const documents = changed('README.md', 'docs/SPEC.md', 'docs/design/tokens.css', '.claude/rules/database.md', 'LICENSE');
    expect(plan(documents, false)).toEqual({ ...nothing, tests: 'none' });
    expect(plan(documents, true)).toEqual({ ...nothing, tests: 'none' });
  });

  it('checks one module of the server, and with the label the tests it can reach', () => {
    const module = changed('src/api/dossier.ts', 'docs/SPEC.md');
    const essentials = { ...everything, web_build: false, learner: false };
    expect(plan(module, false)).toEqual({ ...essentials, tests: 'none' });
    expect(plan(module, true)).toEqual({ ...essentials, tests: 'changed' });
  });

  it('checks the front end alone where only its files changed', () => {
    expect(plan(changed('web/src/pages/more.tsx'), true)).toEqual({
      ...nothing,
      web_types: true,
      lint: true,
      web_build: true,
      essentials: true,
      tests: 'changed',
    });
    expect(plan(changed('src/auth/limits.ts'), false).web_build).toBe(true);
  });

  it('checks the learner service alone where only its files changed', () => {
    const service = changed('learner/learner/app.py', 'learner/uv.lock', 'learner/Dockerfile');
    expect(plan(service, true)).toEqual({ ...nothing, learner: true, essentials: true, tests: 'none' });
    expect(plan([{ status: 'D', path: 'learner/tests/old.py' }, ...changed('src/api/dossier.ts')], true).tests).toBe('changed');
  });

  it.each([
    ['a migration', 'src/db/migrations/0044_new.sql'],
    ['the lockfile', 'pnpm-lock.yaml'],
    ['the workflow', '.github/workflows/ci.yml'],
    ['the dependencies', 'web/package.json'],
    ['the configuration', 'config.example.json'],
    ['the reading of the configuration', 'src/config.ts'],
    ['the environment', 'src/env.ts'],
    ['the test harness', 'src/db/test-db.ts'],
    ['a test helper', 'src/auth/test-session.ts'],
    ['the script that picks', 'scripts/ci-changes.ts'],
    ['the Dockerfile', 'Dockerfile'],
    ['the deployment', 'deploy/compose.yaml'],
    ['a prompt', 'curator/prompt.md'],
  ])('runs every test with the label for %s', (_, path) => {
    expect(plan(changed(path), true).tests).toBe('all');
    expect(plan(changed(path), false).tests).toBe('none');
  });

  it('runs every test, and compiles nothing, for a fixture', () => {
    expect(plan(changed('fixtures/tmdb/movie.json'), true)).toEqual({ ...nothing, tests: 'all' });
  });

  it('runs every test where a file is gone', () => {
    expect(plan([{ status: 'D', path: 'src/api/dossier.ts' }], true).tests).toBe('all');
  });

  it('runs everything where the base cannot be read, with no label too', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const base of [undefined, '', '0000000000000000000000000000000000000000', 'no-such-ref']) {
      expect(plan(changesSince(base), false)).toEqual({ ...everything, tests: 'all' });
    }
    vi.restoreAllMocks();
  });
});

describe('fullTier', () => {
  const own = { name: 'pull_request', fork: 'false', association: 'OWNER' };

  it('is asked for by the label', () => {
    expect(fullTier({ ...own, labels: '[]' })).toBe(false);
    expect(fullTier({ ...own, labels: '["bug"]' })).toBe(false);
    expect(fullTier({ ...own, labels: '["bug","full-ci"]' })).toBe(true);
  });

  it('runs where the labels cannot be read', () => {
    for (const labels of [undefined, '', 'gh: HTTP 502', '{}']) expect(fullTier({ ...own, labels })).toBe(true);
  });

  it("runs without the label for somebody else's pull request", () => {
    expect(fullTier({ ...own, labels: '[]', fork: 'true' })).toBe(true);
    expect(fullTier({ ...own, labels: '[]', fork: undefined })).toBe(true);
    expect(fullTier({ ...own, labels: '[]', association: 'CONTRIBUTOR' })).toBe(true);
    expect(fullTier({ ...own, labels: '[]', association: undefined })).toBe(true);
    expect(fullTier({ ...own, labels: '[]', association: 'COLLABORATOR' })).toBe(false);
  });

  it('runs on a run started by hand or by the clock, and not on a push', () => {
    expect(fullTier({ name: 'workflow_dispatch' })).toBe(true);
    expect(fullTier({ name: 'schedule' })).toBe(true);
    expect(fullTier({})).toBe(true);
    expect(fullTier({ name: 'push' })).toBe(false);
  });
});

describe('the tests that no import leads to', () => {
  it('are told by what they read and start', () => {
    expect(readsFiles("readFileSync('fixtures/a.json', 'utf8')")).toBe(true);
    expect(readsFiles("import { spawnSync } from 'node:child_process';")).toBe(true);
    expect(readsFiles("new URL('../prompt.md', import.meta.url)")).toBe(true);
    expect(readsFiles("import { plan } from './plan.js';")).toBe(false);
  });

  it('reads the status and path of each change', () => {
    expect(parseChanges('M\tsrc/a.ts\nD\tsrc/b.ts\n')).toEqual([
      { status: 'M', path: 'src/a.ts' },
      { status: 'D', path: 'src/b.ts' },
    ]);
  });
});
