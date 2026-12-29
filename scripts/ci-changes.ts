// What a change needs from CI (docs/tickets/INSTRUCTIONS.md §2.2), from the files it touches. When in doubt, more.
// Usage: node scripts/ci-changes.ts [base]. Prints `key=value` lines, and appends them to $GITHUB_OUTPUT.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export type Change = { status: string; path: string };

const fullLabel = 'full-ci';
const trusted = ['OWNER', 'MEMBER', 'COLLABORATOR'];

// Prompts under curator/ and files under fixtures/ are read by the code and the tests
const documents = [/^docs\//, /^\.claude\//, /^(?!curator\/|fixtures\/).*\.md$/, /^LICENSE$/];
// Modules whose tests `vitest --changed` can find by their imports
const modules = /^(src|curator|scripts|web\/src)\/.*\.tsx?$/;
// Modules that every test, or the choice of tests, rests on
// The environment and the configuration: most tests build what they run from them
const underTheTests = [/^src\/(env|config)\.ts$/, /^src\/(.*\/)?test-[\w-]+\.ts$/, /^src\/db\/migrations\//, /^scripts\/ci-changes\.ts$/];
// Read by tests or by the deploy, and nothing to compile
const data = [/^fixtures\//, /^deploy\//];
// The Python service: its checks are its own, and no module or test of the rest reads it
const learnerFiles = /^learner\//;
// What its checks rest on besides
const learnerChecks = [learnerFiles, /^\.github\//, /^package\.json$/, /^scripts\/ci-changes\.ts$/];

/** Whether the tests run at all. `labels` is the JSON list of the pull request's labels, as far as it could be read. */
export function fullTier(event: { name?: string; labels?: string; fork?: string; association?: string }): boolean {
  if (event.name === 'push') return false;
  if (event.name !== 'pull_request' || event.fork !== 'false') return true;
  // Somebody else's pull request has had no local gates
  if (!trusted.includes(event.association ?? '')) return true;
  try {
    const labels: unknown = JSON.parse(event.labels ?? '');
    return !Array.isArray(labels) || labels.includes(fullLabel);
  } catch {
    return true;
  }
}

/** `changes` is undefined where they could not be read, which runs everything. */
export function plan(changes: Change[] | undefined, full: boolean) {
  const code = changes?.filter(({ path }) => !documents.some((pattern) => pattern.test(path)));
  const rest = code?.filter(({ path }) => !learnerFiles.test(path));
  const paths = rest?.map(({ path }) => path) ?? [];
  const learner = !code || code.some(({ path }) => learnerChecks.some((pattern) => pattern.test(path)));
  const under = (prefix: RegExp) => paths.some((path) => prefix.test(path));
  const unknown = !code || paths.some((path) => !modules.test(path) && !path.startsWith('web/') && !data.some((pattern) => pattern.test(path)));
  const server = unknown || under(/^(src|curator|scripts)\//);
  // The front end takes its types from src/
  const web = unknown || under(/^web\//);
  const webTypes = web || under(/^src\//);
  const webBuild = web || under(/^src\/auth\/limits\.ts$/);
  const serverBuild = unknown || under(/^src\//);

  // A file that is gone, or that no test can import, may be what any test depends on
  const everyTest =
    !rest || rest.some(({ status, path }) => status === 'D' || !modules.test(path) || underTheTests.some((pattern) => pattern.test(path)));
  const tests = !rest || (full && rest.length > 0) ? (everyTest ? 'all' : 'changed') : 'none';

  return {
    server_types: server,
    web_types: webTypes,
    lint: server || web,
    server_build: serverBuild,
    web_build: webBuild,
    learner,
    essentials: server || web || learner,
    tests,
  } as const;
}

/** These read files, or start programs, that no import leads to, so `--changed` can miss them: they always run. */
export const readsFiles = (source: string): boolean => /\b(readFileSync|readFile|readdirSync|readdir|createReadStream|globSync)\(|node:child_process|import\.meta\.url/.test(source);

export function parseChanges(diff: string): Change[] {
  return diff
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [status, path] = line.split('\t');
      return { status: status!, path: path! };
    });
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export function changesSince(base: string | undefined): Change[] | undefined {
  if (!base) return undefined;
  try {
    return parseChanges(git('diff', '--name-status', '--no-renames', base, 'HEAD'));
  } catch (error) {
    console.warn(`::warning::cannot compare with ${base}, so everything runs: ${error instanceof Error ? error.message : error}`);
    return undefined;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { EVENT_NAME: name, LABELS: labels, FORK: fork, ASSOCIATION: association, GITHUB_OUTPUT: output } = process.env;
  // A nightly run and one started by hand test everything
  const everything = name === 'schedule' || name === 'workflow_dispatch';
  const changes = everything ? undefined : changesSince(process.argv[2]);
  const picked = plan(changes, fullTier({ name, labels, fork, association }));
  const treeTests =
    picked.tests === 'changed'
      ? git('ls-files', '*.test.ts')
          .split('\n')
          .filter((file) => file && readsFiles(readFileSync(file, 'utf8')))
      : [];
  const lines = Object.entries({ ...picked, tree_tests: treeTests.join(' ') }).map(([key, value]) => `${key}=${value}`);
  console.log([`changed files: ${changes?.length ?? 'unknown'}`, ...lines].join('\n'));
  if (output) appendFileSync(output, `${lines.join('\n')}\n`);
}
