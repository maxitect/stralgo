import { loadConfig } from '../config.js';
import { withJobRun } from '../db/job-run.js';
import { pruneLookups } from '../db/lookups.js';
import { migrateDb } from '../db/migrate.js';
import { adminPassword } from './admin-password.js';
import { backfill, parseBackfillArgs } from './backfill.js';
import { backup } from './backup.js';
import { assertCuratorApi, briefStep, curator, ingestStep } from './curator.js';
import { curatorBrief, parseBriefArgs } from './curator-brief.js';
import { curatorIngestFromStdin } from './curator-ingest.js';
import { dossierDraft } from './dossier-draft.js';
import { dossierRefresh, parseRefreshArgs } from './dossier-refresh.js';
import { refreshState } from './dossier-state.js';
import { embed } from './embed.js';
import { enrich, parseEnrichArgs } from './enrich.js';
import { expand, parseSources } from './expand.js';
import { imdbGenres } from './imdb-genres.js';
import { add, bring, embedAdded, lookup, parseId, parseTitleIds } from './lookup.js';
import { exportLabels, importLabels } from './labels.js';
import { exportOpinions, importOpinions } from './opinions.js';
import { ratings } from './ratings.js';
import { rebuild } from './rebuild.js';
import { sync } from './sync.js';
import { exportVerdicts, importVerdicts } from './verdicts.js';

const registered: Record<string, Parameters<typeof withJobRun>[1]> = {
  backup: () => backup(),
  'curator-ingest': curatorIngestFromStdin,
  embed: () => embed(),
  'imdb-genres': () => imdbGenres(),
  'prune-lookups': pruneLookups,
  ratings: () => ratings(),
  rebuild,
  sync,
};

export const jobs: Record<string, (args: string[]) => Promise<void>> = {
  // Not recorded: `job_runs` does not exist before the first migration
  migrate: () => migrateDb(),
  // Run by hand, not scheduled
  'admin-password': () => adminPassword(),
  'labels:export': () => exportLabels(),
  'labels:import': importLabels,
  'opinions:export': () => exportOpinions(),
  'opinions:import': importOpinions,
  'verdicts:export': () => exportVerdicts(),
  'verdicts:import': importVerdicts,
  // Not scheduled: run by hand, or asked for on the Dossier page with a viewer's slug or `us`
  'dossier-draft': async ([subject]) => {
    await withJobRun('dossier-draft', () => dossierDraft(new Date(), subject));
  },
  'curator-brief': async (args) => {
    const date = parseBriefArgs(args);
    await withJobRun('curator-brief', () => curatorBrief(date));
  },
  // Refused before `job_runs`: a run that never started must not count as the week's
  curator: async () => {
    assertCuratorApi();
    await withJobRun('curator', () => curator({ brief: briefStep, ingest: ingestStep, rebuild: () => jobs.rebuild!([]) }));
  },
  // Switched off or without a key, nothing runs and nothing is recorded (SPEC §7.4)
  'dossier-refresh': async (args) => {
    const subject = parseRefreshArgs(args);
    const state = refreshState(loadConfig());
    if (state !== 'on') {
      console.log(`dossier-refresh: ${state === 'off' ? 'switched off' : 'ANTHROPIC_API_KEY is not set'}, nothing is sent`);
      return;
    }
    await withJobRun('dossier-refresh', () => dossierRefresh(subject));
  },
  // What a page waits for. Each keeps its own outcome, so none is recorded in `job_runs`
  lookup: (args) => lookup(parseId(args)),
  add: (args) => add(parseId(args)),
  bring: (args) => bring(parseId(args)),
  // Vectors for titles a page has added, in turn with the chains. Its own name, so that no chain counts it as its `embed`
  'embed-added': async (args) => {
    const ids = parseTitleIds(args);
    await withJobRun('embed added', () => embedAdded(ids));
  },
  enrich: async (args) => {
    const recheck = parseEnrichArgs(args);
    await withJobRun('enrich', () => enrich(undefined, undefined, recheck));
  },
  // `--all` asks about every title left in one run, by hand
  backfill: async (args) => {
    const all = parseBackfillArgs(args);
    await withJobRun('backfill', () => backfill(undefined, all ? Infinity : undefined));
  },
  // Recorded with its sources, so that the daily and the weekly run are told apart (SPEC §10.4)
  expand: async (args) => {
    const sources = parseSources(args);
    await withJobRun(['expand', ...sources].join(' '), () => expand(sources));
  },
  ...Object.fromEntries(Object.entries(registered).map(([name, job]) => [name, () => withJobRun(name, job)])),
};
