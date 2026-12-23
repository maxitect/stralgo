// Every tunable of the engine, each listed in SPEC.md
export const params = {
  // SPEC §6.8
  row_size: 40,
  // SPEC §5.1: until the engagement engine, a series counts as watched past this episode
  rough_watched_season: 1,
  rough_watched_episode: 3,
} as const;
