export type Person = { slug: string; name: string };
export type Option = { viewers: string[]; label: string };

export const names = (list: readonly string[]) =>
  list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : (list[0] ?? '');

/** An answer as it is sent: no viewer is the answer "nobody". */
export const answered = (viewers: readonly string[]) => (viewers.length ? viewers : 'nobody');

/** "Alex's rating stays.", of those whose rating of a title that nobody watched is kept. */
export function ratingsStay(viewers: readonly Person[], stays: readonly string[] = []) {
  const whose = viewers.filter(({ slug }) => stays.includes(slug)).map(({ name }) => `${name}’s`);
  return whose.length ? `${names(whose)} rating${whose.length > 1 ? 's stay' : ' stays'}.` : '';
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((one) => b.includes(one));

type Choice = {
  /** Every viewer who may have watched, in configuration order. */
  viewers: readonly Person[];
  /** Those who did for sure. */
  known: readonly string[];
  /** Whose page it is, if anyone's. */
  me?: string;
};

export type Question = {
  heading: string;
  /** Why only the others are asked about. */
  why?: string;
  options: Option[];
  /** Viewers to tick for any other combination. `known` watched in each. */
  combine: Person[];
};

/** How "Who watched this?" is put and what it offers. A viewer known to have watched is in every answer. */
export function whoQuestion(title: string, { viewers, known, me }: Choice): Question {
  const slugs = viewers.map(({ slug }) => slug);
  const others = viewers.filter(({ slug }) => !known.includes(slug));
  const combine = viewers.length > 2 && others.length > 1 ? others : [];
  if (!known.length) {
    const everyone = { viewers: slugs, label: viewers.length === 2 ? names(viewers.map(({ name }) => name)) : 'Everyone' };
    const singles = viewers.map(({ slug, name }) => ({ viewers: [slug], label: name }));
    return { heading: `Who watched ${title}?`, options: viewers.length > 1 ? [everyone, ...singles] : singles, combine };
  }
  const raters = names(viewers.filter(({ slug }) => known.includes(slug)).map(({ name }) => name));
  const why = `${raters} rated it as seen, so we only ask about ${names(others.map(({ slug, name }) => (slug === me ? 'you' : name)))}.`;
  if (viewers.length === 2 && me) {
    const other = viewers.find(({ slug }) => slug !== me)!;
    const mine = known.includes(me);
    return {
      heading: mine ? `Did ${other.name} watch ${title} with you?` : `Did you watch ${title} with ${other.name}?`,
      why: mine ? undefined : why,
      options: [
        { viewers: slugs, label: 'Yes, both of us' },
        { viewers: [...known], label: mine ? 'No, only me' : `No, only ${raters}` },
      ],
      combine,
    };
  }
  return {
    heading: `Who else watched ${title}?`,
    why,
    options: [
      { viewers: [...known], label: 'Nobody else' },
      ...others.map(({ slug, name }) => ({ viewers: slugs.filter((one) => one === slug || known.includes(one)), label: name })),
      ...(others.length > 1 ? [{ viewers: slugs, label: 'Everyone' }] : []),
    ],
    combine,
  };
}

/** The highlighted answer, apart from the rest. */
export function withGuess(options: Option[], guess: readonly string[], viewers: readonly Person[]) {
  const found = options.find((one) => same(one.viewers, guess));
  return {
    guess: found ?? { viewers: [...guess], label: names(viewers.filter(({ slug }) => guess.includes(slug)).map(({ name }) => name)) },
    rest: options.filter((one) => one !== found),
  };
}
