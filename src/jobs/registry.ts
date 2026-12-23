import { withJobRun } from '../db/job-run.js';
import { migrateDb } from '../db/migrate.js';
import { backup } from './backup.js';
import { assertCuratorApi, briefStep, curator } from './curator.js';
import { curatorBrief, parseBriefArgs } from './curator-brief.js';
import { curatorIngestFromStdin } from './curator-ingest.js';
import { dossierDraft } from './dossier-draft.js';
import { embed } from './embed.js';
import { enrich, parseEnrichArgs } from './enrich.js';
import { expand, parseSources } from './expand.js';
import { exportLabels, importLabels } from './labels.js';
import { exportOpinions, importOpinions } from './opinions.js';
import { ratings } from './ratings.js';
import { rebuild } from './rebuild.js';
import { sync } from './sync.js';

// TODO(T035): wire the ingest to the curator-ingest job (T034) once it is merged
const unwired = () => Promise.reject(new Error('The curator chain is not wired yet'));

const registered: Record<string, Parameters<typeof withJobRun>[1]> = {
  backup: () => backup(),
  // Run once per environment, not scheduled
  'dossier-draft': () => dossierDraft(),
  'curator-ingest': curatorIngestFromStdin,
  embed: () => embed(),
  ratings: () => ratings(),
  rebuild,
  sync,
};

export const jobs: Record<string, (args: string[]) => Promise<void>> = {
  // Not recorded: `job_runs` does not exist before the first migration
  migrate: () => migrateDb(),
  // Run by hand, not scheduled
  'labels:export': () => exportLabels(),
  'labels:import': importLabels,
  'opinions:export': () => exportOpinions(),
  'opinions:import': importOpinions,
  'curator-brief': async (args) => {
    const date = parseBriefArgs(args);
    await withJobRun('curator-brief', () => curatorBrief(date));
  },
  // Refused before `job_runs`: a run that never started must not count as the week's
  curator: async () => {
    assertCuratorApi();
    await withJobRun('curator', () => curator({ brief: briefStep, ingest: unwired, rebuild: () => jobs.rebuild!([]) }));
  },
  enrich: async (args) => {
    const recheck = parseEnrichArgs(args);
    await withJobRun('enrich', () => enrich(undefined, undefined, recheck));
  },
  // Recorded with its sources, so that the daily and the weekly run are told apart (SPEC §10.4)
  expand: async (args) => {
    const sources = parseSources(args);
    await withJobRun(['expand', ...sources].join(' '), () => expand(sources));
  },
  ...Object.fromEntries(Object.entries(registered).map(([name, job]) => [name, () => withJobRun(name, job)])),
};
