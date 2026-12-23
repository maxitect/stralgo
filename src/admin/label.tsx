import { raw } from 'hono/html';
import { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { labelEntries } from './label-entries.js';

type Page = Awaited<ReturnType<typeof labelEntries>>;
type Entry = Page['unlabelled'][number];

/** The Label page's form. `keep` leaves the audience as it is; a viewer's button or Everyone overrides the ticked boxes. */
export function labelSchema(slugs: string[]) {
  const slug = z.enum(slugs);
  return z
    .object({
      title: z.string().regex(/^tt\d+$/),
      viewer: z.union([slug.transform((one) => [one]), z.array(slug)]).default([]),
      only: slug.optional(),
      everyone: z.literal('yes').optional(),
      keep: z.literal('yes').optional(),
      seen: z.literal('on').optional(),
      // The entry to return to
      at: z.string().regex(/^(labelled-)?tt\d+$/).optional(),
    })
    .transform(({ viewer, only, everyone, keep, seen, ...form }) => ({
      ...form,
      keep: keep !== undefined,
      slugs: everyone ? slugs : only ? [only] : [...new Set(viewer)],
      seen: seen !== undefined,
    }))
    .refine((form) => form.keep || form.slugs.length > 0, { error: 'An audience needs at least one viewer' });
}

const style = `
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 40rem; padding: 0 12px; }
  .remaining { position: sticky; top: 0; background: Canvas; padding: 8px 0; margin: 0; font-weight: 600; }
  ul { list-style: none; padding: 0; }
  /* For a moment after the page loads, so that a double tap does not also answer the entry that has moved up */
  form { animation: settle 600ms; }
  @keyframes settle { from, to { pointer-events: none; } }
  li { border-top: 1px solid #8886; padding: 12px 0; scroll-margin-top: 3rem; }
  .title { display: flex; gap: 12px; }
  .title img { flex: none; object-fit: cover; background: #8883; }
  .title p { margin: 0 0 4px; }
  .seen { display: flex; align-items: center; gap: 10px; min-height: 44px; }
  input[type=checkbox] { width: 24px; height: 24px; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
  button { flex: 1 1 6rem; min-height: 52px; font: inherit; border: 2px solid #8888; border-radius: 8px; background: none; color: inherit; }
  button.on { border-color: #1a6fd4; background: #1a6fd4; color: #fff; font-weight: 600; }
  fieldset { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; border: 0; padding: 8px 0 0; margin: 0; }
  fieldset button { flex-basis: 100%; }
`;

const same = (a: number[], b: number[]) => a.length === b.length && a.every((id) => b.includes(id));

const seenLabel = 'Already seen before Stremio';

function TitleEntry({
  id,
  entry,
  viewers,
  at,
  labelled = false,
  date,
}: {
  id: string;
  entry: Entry;
  viewers: Page['viewers'];
  at: string | undefined;
  labelled?: boolean;
  date: Intl.DateTimeFormat;
}) {
  const { titleId, audience } = entry;
  const everyone = audience.length === viewers.length;
  const combination = !everyone && audience.length > 1;
  const marked = (on: boolean) => (on ? 'on' : undefined);
  const names = viewers.filter((viewer) => audience.includes(viewer.id)).map((viewer) => viewer.name);
  return (
    <li id={id}>
      <div class="title">
        <img src={posterUrl(titleId)} alt="" width="72" height="108" loading="lazy" referrerpolicy="no-referrer" />
        <div>
          <p>
            <strong>{entry.name}</strong>
          </p>
          <p>
            {entry.type === 'series' ? 'Series' : 'Film'}
            {entry.year && ` · ${entry.year}`}
          </p>
          <p>{entry.engagement}</p>
          {entry.lastWatched && <p>Last watched {date.format(entry.lastWatched)}</p>}
          <p>
            {entry.automatic ? 'Automatic' : labelled ? 'Labelled' : 'Guess'}: {everyone ? 'Everyone' : names.join(', ')}
            {entry.seen && ` · ${seenLabel}`}
          </p>
        </div>
      </div>
      {/* Without autocomplete="off", Back ticks the boxes again by position, on another title */}
      <form method="post" action="label" autocomplete="off">
        <input type="hidden" name="title" value={titleId} />
        {at && <input type="hidden" name="at" value={at} />}
        <label class="seen">
          <input
            type="checkbox"
            name="seen"
            checked={entry.seen}
            onchange={labelled ? 'this.form.elements.keep.click()' : undefined}
          />{' '}
          {seenLabel}
        </label>
        {labelled && <button name="keep" value="yes" hidden />}
        <div class="buttons">
          {viewers.map((viewer) => (
            <button name="only" value={viewer.slug} class={marked(same(audience, [viewer.id]))}>
              {viewer.name}
            </button>
          ))}
          <button name="everyone" value="yes" class={marked(everyone)}>
            Everyone
          </button>
        </div>
        {viewers.length > 2 && (
          <fieldset>
            {viewers.map((viewer) => (
              <label class="seen">
                <input type="checkbox" name="viewer" value={viewer.slug} checked={combination && audience.includes(viewer.id)} />
                {viewer.name}
              </label>
            ))}
            <button class={marked(combination)}>Save</button>
          </fieldset>
        )}
      </form>
    </li>
  );
}

export function LabelPage({ viewers, queued, unlabelled, labelled, date }: Page & { date: Intl.DateTimeFormat }) {
  const toAnswer = (list: Entry[]) => (
    <ul>
      {list.map((entry, index) => (
        // After a tap this entry has moved, so the page returns to the one that takes its place
        <TitleEntry id={entry.titleId} entry={entry} viewers={viewers} at={(list[index + 1] ?? list[index - 1])?.titleId} date={date} />
      ))}
    </ul>
  );
  return (
    <>
      <style>{raw(style)}</style>
      <p class="remaining">
        <span id="remaining">{queued.length + unlabelled.length}</span> to label
      </p>
      <p>Tap who watched it. Tick the box only if they had already seen it somewhere else before that.</p>
      {queued.length > 0 && (
        <>
          <h2 id="queue">Queue ({queued.length})</h2>
          {toAnswer(queued)}
          {unlabelled.length > 0 && <h2>Not yet attributed ({unlabelled.length})</h2>}
        </>
      )}
      {toAnswer(unlabelled)}
      <h2 id="labelled">Labelled ({labelled.length})</h2>
      <ul>
        {labelled.map((entry) => {
          // Not the bare title id: when another phone has labelled the next title, the page must not jump down here
          const id = `labelled-${entry.titleId}`;
          return <TitleEntry id={id} entry={entry} viewers={viewers} at={id} labelled date={date} />;
        })}
      </ul>
    </>
  );
}
