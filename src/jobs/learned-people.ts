import { learnedPeople } from '../engine/people.js';
import { buildProfile } from '../engine/profile.js';
import { readCredits } from '../db/people.js';
import { loadProfileInputs } from '../db/profile-inputs.js';

/** Each active viewer with the people learned from their history on a date, strongest first. */
export async function loadLearnedPeople(today: Date) {
  const loaded = await loadProfileInputs();
  // Without vectors no taste clusters are made, which nothing here reads and which take most of the time
  const inputs = { ...loaded, titles: loaded.titles.map((title) => ({ ...title, vector: undefined })) };
  const profiles = inputs.viewers.map((viewer) => ({ viewer, profile: buildProfile(viewer, inputs, today) }));
  const titleIds = profiles.flatMap(({ profile }) =>
    [...profile.exemplars, ...profile.antiExemplars].map((entry) => entry.titleId),
  );
  const credits = await readCredits([...new Set(titleIds)]);
  return profiles.map(({ viewer, profile }) => ({ viewer, people: learnedPeople(profile, credits) }));
}
