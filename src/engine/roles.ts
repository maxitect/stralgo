import type { personRoleTallies } from '../db/schema/index.js';
import { params } from './params.js';

export const personRoles = ['actor', 'director', 'creator', 'writer', 'producer', 'composer', 'cinematographer', 'editor'] as const;
export type Role = (typeof personRoles)[number];

/** A credit as TMDB gives it. A part of a cast has no `job`. */
type Credit = {
  id: number;
  media_type: 'movie' | 'tv';
  vote_count: number;
  genre_ids: number[];
  episode_count?: number;
  character?: string | null;
  order?: number;
  job?: string;
};

type Tally = Pick<typeof personRoleTallies.$inferSelect, 'role' | 'titles' | 'weight'>;

// TMDB's genres of a talk show, a news programme and a reality show: nobody is known for turning up on one
const APPEARANCE_GENRES = [10767, 10763, 10764];
const AS_THEMSELVES = /\b(self|himself|herself|themselves|themself)\b|archive (footage|material)|uncredited|cameo/i;

// Crew jobs that are no role here, such as an executive producer or the author of the characters, count nowhere
const JOBS: Partial<Record<string, Role>> = {
  Director: 'director',
  Creator: 'creator',
  Writer: 'writer',
  Screenplay: 'writer',
  Teleplay: 'writer',
  Story: 'writer',
  'Co-Writer': 'writer',
  Novel: 'writer',
  Producer: 'producer',
  'Original Music Composer': 'composer',
  Composer: 'composer',
  Music: 'composer',
  'Director of Photography': 'cinematographer',
  Editor: 'editor',
};

// Which of TMDB's departments is which role, for a near tie
const DEPARTMENTS: Partial<Record<string, Role>> = {
  Acting: 'actor',
  Directing: 'director',
  Creator: 'creator',
  Writing: 'writer',
  Production: 'producer',
  Sound: 'composer',
  Camera: 'cinematographer',
  Editing: 'editor',
};

/** The role a credit counts in and how much of its title's votes, or nothing where it counts nowhere. */
function counted({ media_type, genre_ids, episode_count, character, order, job }: Credit): [Role, number] | undefined {
  if (genre_ids.some((genre) => APPEARANCE_GENRES.includes(genre))) return undefined;
  const role = job === undefined ? 'actor' : JOBS[job];
  if (!role) return undefined;
  // A creator is credited once for the whole series
  if (media_type === 'tv' && role !== 'creator' && (episode_count ?? 1) < params.roles_series_min_episodes) return undefined;
  if (role !== 'actor') return [role, 1];
  if (AS_THEMSELVES.test(character ?? '') || (order ?? 0) >= params.guest_billing_order) return undefined;
  return [role, (order ?? 0) < params.roles_leading_billing ? 1 : params.roles_lesser_part_weight];
}

/**
 * For each role of a person, their well-known titles and the weight of all of them by votes (SPEC §4.1). A title counts
 * once in a role, however many credits it has there.
 */
export function tallyRoles(credits: readonly Credit[]): Tally[] {
  const byRole = new Map<Role, Map<string, { votes: number; share: number }>>();
  for (const credit of credits) {
    const found = counted(credit);
    if (!found) continue;
    const [role, share] = found;
    const titles = byRole.get(role) ?? new Map<string, { votes: number; share: number }>();
    const title = `${credit.media_type} ${credit.id}`;
    titles.set(title, { votes: credit.vote_count, share: Math.max(share, titles.get(title)?.share ?? 0) });
    byRole.set(role, titles);
  }
  return [...byRole].map(([role, titles]) => ({
    role,
    titles: [...titles.values()].filter(({ votes, share }) => share === 1 && votes >= params.roles_known_votes).length,
    weight: Math.round([...titles.values()].reduce((sum, { votes, share }) => sum + votes * share, 0)),
  }));
}

/**
 * The roles a person is named by, what they are most famous for first (SPEC §4.1): the one of most weight, or that of
 * TMDB's department where it comes close or where the most is a producer's, since many are credited as one. Then each
 * with enough of that weight and enough well-known titles. When in doubt a role is left out.
 */
export function namedRoles(tallies: readonly Tally[], knownFor: string | null): Role[] {
  const heaviest = [...tallies]
    .filter(({ weight }) => weight > 0)
    .sort((a, b) => b.weight - a.weight || personRoles.indexOf(a.role) - personRoles.indexOf(b.role));
  const [most] = heaviest;
  if (!most) return [];
  const known = heaviest.find(({ role }) => role === DEPARTMENTS[knownFor ?? '']);
  const first = known && (most.role === 'producer' || known.weight >= most.weight * params.roles_near_tie) ? known : most;
  const further = heaviest.filter(({ role, titles, weight }) => {
    if (role === first.role) return false;
    const [share, least] =
      role === 'producer'
        ? [params.roles_producer_share, params.roles_producer_titles]
        : [params.roles_further_share, params.roles_further_titles];
    return weight >= first.weight * share && titles >= least;
  });
  return [first, ...further].slice(0, params.roles_max).map(({ role }) => role);
}
