import { addDossierVersion, dossierSubjects, readDossiers, readTitleFacts } from '../db/dossiers.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { readStatedTastes } from '../db/tastes.js';
import { draftDossiers } from './dossier-text.js';
import type { HouseholdDb } from '../db/index.js';

/**
 * Writes version 1 for each subject that has no dossier, and leaves the others alone (SPEC §7.4). With a subject, a
 * viewer's slug or `us`, it also writes a new draft over one that is still a draft.
 */
export async function dossierDraft(db: HouseholdDb, today = new Date(), subject?: string) {
  const inputs = await loadProfileInputs(db);
  const facts = await readTitleFacts(inputs.titles.map(({ titleId }) => titleId));
  const drafted = new Set((await readDossiers(db)).map(({ viewerId }) => viewerId));
  const drafts = draftDossiers(inputs, facts, today, await readStatedTastes(db));
  const asked = subject && dossierSubjects([...inputs.viewers]).find(({ slug }) => (slug || 'us') === subject);
  if (subject && !asked) throw new Error('dossier-draft: no such viewer');
  const wanted = drafts.filter(({ viewerId }) => (asked ? viewerId === asked.viewerId : !drafted.has(viewerId)));

  const lengths: number[] = [];
  for (const draft of wanted) {
    const note = 'Drafted from the answers and the watch history';
    const version = await addDossierVersion(db, { ...draft, note, source: 'draft' });
    if (version) lengths.push(draft.body.length);
  }

  console.log(
    `dossier-draft: ${lengths.length} of ${drafts.length} dossiers drafted` +
      (lengths.length ? `, ${lengths.join(', ')} characters` : ''),
  );
  return { rowsRead: inputs.titles.length, rowsWritten: lengths.length, rowsSkipped: drafts.length - lengths.length };
}
