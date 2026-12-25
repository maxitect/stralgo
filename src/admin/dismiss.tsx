import { raw } from 'hono/html';
import { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { dismissEntries } from './dismiss-entries.js';

type Page = Awaited<ReturnType<typeof dismissEntries>>;
type Entry = Page['sections'][number]['entries'][number];

// The longest a date can be
const MAX_TIME = 8.64e15;

/** The search text, cut to what a title needs. The database takes no NUL. */
export const searchSchema = z
  .string()
  .transform((text) => text.replaceAll('\0', '').trim().slice(0, 100))
  .catch('');

/**
 * The Dismiss page's forms. One of `not`, `us` or the seen fields names the action; with `at`, the time of an
 * earlier one, it is taken back.
 */
export function dismissSchema(slugs: string[]) {
  const slug = z.enum(slugs);
  const yes = z.literal('yes').optional();
  return z
    .strictObject({
      title: z.string().regex(/^tt\d+$/),
      q: searchSchema.default(''),
      not: slug.optional(),
      us: yes,
      only: slug.optional(),
      everyone: yes,
      viewer: z.union([slug.transform((one) => [one]), z.array(slug)]).default([]),
      seen: yes,
      at: z.coerce.number().int().positive().max(MAX_TIME).optional(),
    })
    .transform(({ title, q, not, us, only, everyone, viewer, seen, at }) => ({
      title,
      q,
      at: at === undefined ? undefined : new Date(at),
      not,
      us: us !== undefined,
      seen: seen !== undefined || only !== undefined || everyone !== undefined,
      seenBy: everyone ? slugs : only ? [only] : [...new Set(viewer)],
    }))
    .refine((form) => [form.not !== undefined, form.us, form.seen].filter(Boolean).length === 1, { error: 'One action at a time' })
    .refine((form) => !form.us || form.at !== undefined || slugs.length > 1, { error: 'One viewer has nobody to share a row with' })
    .refine((form) => !form.seen || form.at !== undefined || form.seenBy.length > 0, { error: 'Nobody saw it' });
}

const style = `
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 40rem; padding: 0 12px; }
  ul { list-style: none; padding: 0; }
  /* For a moment after the page loads, so that a double tap does not also act on what has moved under the finger */
  form[method=post] { animation: settle 600ms; }
  @keyframes settle { from, to { pointer-events: none; } }
  li { border-top: 1px solid #8886; padding: 12px 0; scroll-margin-top: 1rem; }
  .title { display: flex; gap: 12px; }
  .title img { flex: none; object-fit: cover; background: #8883; }
  .title p { margin: 0 0 4px; }
  .search { display: flex; gap: 8px; margin: 12px 0; }
  .search input { flex: 1; min-width: 0; min-height: 44px; font: inherit; }
  .buttons { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
  button { flex: 1 1 6rem; min-height: 48px; font: inherit; border: 2px solid #8888; border-radius: 8px; background: none; color: inherit; }
  .search button { flex: none; padding: 0 16px; }
  button.on { border-color: #1a6fd4; background: #1a6fd4; color: #fff; }
  label { display: flex; align-items: center; gap: 8px; min-height: 44px; }
  input[type=checkbox] { width: 24px; height: 24px; }
`;

const ANSWERS = {
  favourite: 'all-time favourite',
  liked: 'liked it',
  disliked: 'didn’t like it',
  interested: 'wants to watch',
  not_interested: 'doesn’t want to',
  skip: 'skipped',
};

const describe = ({ type, year }: Pick<Entry, 'type' | 'year'>) =>
  [type === 'series' ? 'Series' : 'Film', year].filter(Boolean).join(' · ');

const Hidden = ({ title, query }: { title: string; query: string }) => (
  <>
    <input type="hidden" name="title" value={title} />
    {query && <input type="hidden" name="q" value={query} />}
  </>
);

type EntryProps = { entry: Entry; viewers: Page['viewers']; household: boolean; query: string };

function TitleEntry({ entry, viewers, household, query }: EntryProps) {
  const nameOf = (id: number) => viewers.find((viewer) => viewer.id === id)?.name;
  const seen = viewers.filter((viewer) => entry.seenBy.includes(viewer.id));
  const said = [
    ...entry.answers.flatMap(({ viewerId, opinion }) => (nameOf(viewerId) ? [`${nameOf(viewerId)}: ${ANSWERS[opinion]}`] : [])),
    ...(entry.forUs && viewers.length > 1 ? ['Not for us'] : []),
    ...(seen.length ? [`Seen elsewhere: ${seen.map((viewer) => viewer.name).join(', ')}`] : []),
  ];
  const marked = (on: boolean) => (on ? 'on' : undefined);
  const single = viewers.length === 1;
  return (
    <li id={`t-${entry.titleId}`}>
      <div class="title">
        <img src={posterUrl(entry.titleId)} alt="" width="54" height="81" loading="lazy" referrerpolicy="no-referrer" />
        <div>
          <p>
            <strong>{entry.name}</strong>
          </p>
          <p>{describe(entry)}</p>
          {said.length > 0 && <p>{said.join(' · ')}</p>}
        </div>
      </div>
      <form method="post" action="dismiss" autocomplete="off">
        <Hidden title={entry.titleId} query={query} />
        <div class="buttons">
          {entry.notFor.map((viewer) => (
            <button name="not" value={viewer.slug}>
              Not for {viewer.name}
            </button>
          ))}
          {household && !single && (
            <button name="us" value="yes" class={marked(entry.forUs)}>
              Not for us
            </button>
          )}
        </div>
        {household && (
          <div class="buttons">
            {single ? (
              <button name="everyone" value="yes" class={marked(seen.length > 0)}>
                Seen elsewhere
              </button>
            ) : (
              <>
                <span>Seen elsewhere:</span>
                {viewers.map((viewer) => (
                  <button name="only" value={viewer.slug} class={marked(entry.seenBy.includes(viewer.id))}>
                    {viewer.name}
                  </button>
                ))}
                <button name="everyone" value="yes" class={marked(seen.length === viewers.length)}>
                  Everyone
                </button>
              </>
            )}
          </div>
        )}
        {household && viewers.length > 2 && (
          <div class="buttons">
            {viewers.map((viewer) => (
              <label>
                <input type="checkbox" name="viewer" value={viewer.slug} />
                {viewer.name}
              </label>
            ))}
            <button name="seen" value="yes">
              Seen by those ticked
            </button>
          </div>
        )}
      </form>
    </li>
  );
}

export function DismissPage({ viewers, household, query, more, sections, recent, date }: Page & { date: Intl.DateTimeFormat }) {
  return (
    <>
      <style>{raw(style)}</style>
      <form class="search" method="get" action="dismiss" role="search">
        <input type="search" name="q" value={query} placeholder="Search titles" aria-label="Search titles" maxlength={100} />
        <button>Search</button>
      </form>
      <p>
        <a href="#recent">Recent actions</a>
        {query && (
          <>
            {' · '}
            <a href="dismiss">Today's rows</a>
          </>
        )}
      </p>
      <p>A change shows in the rows after their next rebuild.</p>
      {!sections.length &&
        (query ? (
          <p>No title found. A title that is missing from the catalogue cannot be added here yet.</p>
        ) : (
          <p>No rows yet. Search for a title.</p>
        ))}
      {sections.map(({ heading, entries }) => (
        <section>
          <h2>{heading}</h2>
          <ul>
            {entries.map((entry) => (
              <TitleEntry entry={entry} viewers={viewers} household={household} query={query} />
            ))}
          </ul>
        </section>
      ))}
      {more && <p>More titles match. Type more of the name.</p>}
      <h2 id="recent">Recent actions</h2>
      {!recent.length && <p>None.</p>}
      <ul>
        {recent.map((action) => {
          const [viewer] = action.by;
          const what =
            action.action === 'us'
              ? 'Not for us'
              : action.action === 'not'
                ? `Not for ${viewer!.name}`
                : `Seen elsewhere: ${action.by.map(({ name }) => name).join(', ')}`;
          return (
            <li>
              <p>
                {what}: <strong>{action.name}</strong> ({describe(action)}), {date.format(action.at)}
              </p>
              <form method="post" action="dismiss" autocomplete="off">
                <Hidden title={action.titleId} query={query} />
                <input type="hidden" name="at" value={String(action.at.getTime())} />
                <div class="buttons">
                  <button
                    name={action.action === 'seen' ? 'seen' : action.action}
                    value={action.action === 'not' ? viewer!.slug : 'yes'}
                  >
                    Undo
                  </button>
                </div>
              </form>
            </li>
          );
        })}
      </ul>
    </>
  );
}
