import { writeProposedAudience } from '../db/audiences.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { attribute as attributeTitle, ownExemplars } from '../engine/attribution.js';
import { params } from '../engine/params.js';
import { isImdbId } from './library-row.js';

/**
 * Gives every library title with no audience one from the attribution engine (SPEC §4.5): applied at
 * `attribution_confidence`, queued for the household below it. A title with no vector waits for a later run.
 */
export async function attribute(today = new Date()) {
  const inputs = await loadProfileInputs();
  // One viewer has nothing to attribute: every title already reads as theirs
  const unlabelled =
    inputs.viewers.length > 1
      ? inputs.titles.filter((title) => title.item && !title.audience && isImdbId(title.titleId))
      : [];
  const profiles = unlabelled.length ? ownExemplars(inputs, today) : [];

  const counts = { auto: 0, queued: 0, skipped: 0 };
  for (const { titleId, vector } of unlabelled) {
    if (!vector) {
      counts.skipped += 1;
      continue;
    }
    const { viewerIds, confidence } = attributeTitle({ vector }, profiles);
    const source = confidence >= params.attribution_confidence ? 'auto' : 'guess';
    // Refused when the title has a manual audience whose viewers are all deactivated: only a new one replaces it
    if (await writeProposedAudience(titleId, viewerIds, source, confidence)) {
      counts[source === 'auto' ? 'auto' : 'queued'] += 1;
    }
  }

  console.log(`attribute: ${counts.auto} auto, ${counts.queued} queued, ${counts.skipped} skipped with no vector`);
  return { rowsRead: unlabelled.length, rowsWritten: counts.auto + counts.queued, rowsSkipped: counts.skipped };
}
