import { addDossierVersion, readDossiers, readTitleFacts } from '../db/dossiers.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { draftDossiers } from './dossier-text.js';

/** Writes version 1 for each subject that has no dossier, and leaves the others alone (SPEC §7.4). */
export async function dossierDraft(today = new Date()) {
  const inputs = await loadProfileInputs();
  const facts = await readTitleFacts(inputs.titles.map(({ titleId }) => titleId));
  const drafted = new Set((await readDossiers()).map(({ viewerId }) => viewerId));
  const drafts = draftDossiers(inputs, facts, today);

  const lengths: number[] = [];
  for (const draft of drafts.filter(({ viewerId }) => !drafted.has(viewerId))) {
    const version = await addDossierVersion({ ...draft, note: 'Drafted from the watch history', source: 'draft' });
    if (version) lengths.push(draft.body.length);
  }

  console.log(
    `dossier-draft: ${lengths.length} of ${drafts.length} dossiers drafted` +
      (lengths.length ? `, ${lengths.join(', ')} characters` : ''),
  );
  return { rowsRead: inputs.titles.length, rowsWritten: lengths.length, rowsSkipped: drafts.length - lengths.length };
}
