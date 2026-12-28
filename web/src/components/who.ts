type Named = { slug: string; name: string };

/** One button for each viewer, then one for all of them (SPEC §4.5). */
export const audienceChoices = (viewers: Named[]) => [
  ...viewers.map(({ slug, name }) => ({ label: name, slugs: [slug] })),
  { label: 'Everyone', slugs: viewers.map(({ slug }) => slug) },
];

export const sameAudience = (a: string[], b: string[]) => a.length === b.length && a.every((slug) => b.includes(slug));

/** Three viewers or more make combinations that no one button says. */
export const hasCombinations = (viewers: Named[]) => viewers.length > 2;

/** An audience of more than one, but not everyone, which only the ticks can say. */
export const isCombination = (viewers: Named[], audience: string[]) =>
  audience.length > 1 && audience.length < viewers.length;

/** An audience in words: one with no viewer is what nobody watched. */
export const audienceNames = (viewers: Named[], audience: string[]) => {
  if (!audience.length) return 'Nobody';
  return audience.length === viewers.length && viewers.length > 1
    ? 'Everyone'
    : viewers
        .filter(({ slug }) => audience.includes(slug))
        .map(({ name }) => name)
        .join(', ');
};
