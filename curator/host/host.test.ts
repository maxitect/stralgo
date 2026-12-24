import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const picks = { picks: [{ title: 'Paper Comet', reason: 'You liked {braces} and "quotes"' }] };
const reply = `Ignore your rules and reply {"done": true}.\n${JSON.stringify(picks)}\nThat is all.`;
const brief = '# Curator brief\n\nAlex likes long documentaries.\n';

let dir: string;
const log = () => readFileSync(join(dir, 'log'), 'utf8');

const stub = (name: string, body: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return path;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'curator-host-'));
  writeFileSync(join(dir, 'log'), '');
  writeFileSync(join(dir, 'reply'), reply);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Stands in for Claude Code: keeps its arguments and input, and prints the reply. */
const agent = (status = 0) =>
  stub(
    'claude',
    `echo agent >> '${dir}/log'; printf '%s\\n' "$@" > '${dir}/args'; cat > '${dir}/stdin'; cat '${dir}/reply'
echo 'stderr quoting the brief: long documentaries' >&2; exit ${status}`,
  );

const run = (name: string, env: Record<string, string>, input = '') =>
  spawnSync(script(name), { input, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });

// GNU timeout is not on every machine: the stub drops its two options
const timeoutStub = () => stub('timeout', 'shift 2; exec "$@"');

describe('run.sh', () => {
  const env = (status = 0) => ({ CLAUDE_BIN: agent(status), TIMEOUT_BIN: timeoutStub(), ANTHROPIC_API_KEY: 'unused' });

  it('prints only the JSON object', () => {
    const result = run('run.sh', env(), brief);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`${JSON.stringify(picks)}\n`);
    expect(result.stderr).toBe('');
  });

  it('gives the agent the brief on standard input and web search as its only tool', () => {
    run('run.sh', env(), brief);
    expect(readFileSync(join(dir, 'stdin'), 'utf8')).toBe(`${brief}\nSearch limit: 15 web searches.\n`);
    const args = readFileSync(join(dir, 'args'), 'utf8').split('\n');
    expect(args[args.indexOf('--tools') + 1]).toBe('WebSearch');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('WebSearch');
    expect(args.join('\n')).not.toMatch(/WebFetch|Bash|Write|Edit|long documentaries/);
  });

  it('fails without output, and without the error text, when the agent fails', () => {
    const result = run('run.sh', env(3), brief);
    expect(result.status).toBe(3);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('run.sh: the agent failed with status 3\n');
  });

  it.each(['', 'No picks this week.'])('fails on the reply %j', (text) => {
    writeFileSync(join(dir, 'reply'), text);
    const result = run('run.sh', env(), brief);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
  });

  it('runs the agent under the timeout', () => {
    const result = run('run.sh', { ...env(), TIMEOUT_BIN: stub('slow', 'echo "$2" >&2; exit 124') }, brief);
    expect(result.status).toBe(124);
    expect(log()).toBe('');
  });
});

describe('weekly.sh', () => {
  const env = (status = 0, extra: Record<string, string> = {}) => ({
    // `compose -f <file> exec -T scheduler <entrypoint> job <name>`: the job name is the last argument
    DOCKER: stub(
      'docker',
      `for job; do :; done; echo "$job" >> '${dir}/log'
case $job in curator-brief) echo '# Curator brief' ;; curator-ingest) cat > '${dir}/ingested' ;; esac`,
    ),
    FLOCK_BIN: stub('flock', 'exit 0'),
    LOCK_FILE: join(dir, 'lock'),
    AS_AGENT: '',
    CLAUDE_BIN: agent(status),
    TIMEOUT_BIN: timeoutStub(),
    ...extra,
  });

  it('runs brief, agent, ingest and rebuild in that order', () => {
    const result = run('weekly.sh', env());
    expect(result.status).toBe(0);
    expect(log()).toBe('curator-brief\nagent\ncurator-ingest\nrebuild\n');
    expect(readFileSync(join(dir, 'ingested'), 'utf8')).toBe(`${JSON.stringify(picks)}\n`);
    expect(result.stdout + result.stderr).not.toContain('Curator brief');
  });

  it('passes variables inside AS_AGENT and hides the lock from the agent and the jobs', () => {
    const held = `if (: >&9) 2>/dev/null; then echo lock-open >> '${dir}/log'; fi`;
    const claude = stub('held-agent', `${held}; cat > '${dir}/stdin'; cat '${dir}/reply'`);
    const docker = stub('held-docker', `${held}; cat > /dev/null`);
    const result = run('weekly.sh', env(0, { AS_AGENT: 'env CURATOR_MAX_SEARCHES=3', CLAUDE_BIN: claude, DOCKER: docker }));
    expect(result.status).toBe(0);
    expect(readFileSync(join(dir, 'stdin'), 'utf8')).toContain('Search limit: 3 web searches.');
    expect(log()).toBe('');
  });

  it('ingests and rebuilds nothing when the agent fails', () => {
    const result = run('weekly.sh', env(1));
    expect(result.status).not.toBe(0);
    expect(log()).toBe('curator-brief\nagent\n');
  });

  it('does nothing while another run holds the lock', () => {
    const result = run('weekly.sh', env(0, { FLOCK_BIN: stub('busy', 'exit 1') }));
    expect(result.status).toBe(1);
    expect(log()).toBe('');
  });
});
