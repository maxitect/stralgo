import { raw } from 'hono/html';
import { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { labelEntries } from './label-entries.js';

type Page = Awaited<ReturnType<typeof labelEntries>>;
type Entry = Page['unlabelled'][number];

const titleId = z.string().regex(/^tt\d+$/);

/** The Label page's form. A viewer's button or Everyone overrides the ticked boxes. */
export function labelSchema(slugs: string[]) {
  const slug = z.enum(slugs);
  return z
    .object({
      title: titleId,
      viewer: z.union([slug.transform((one) => [one]), z.array(slug)]).default([]),
      only: slug.optional(),
      everyone: z.literal('yes').optional(),
      seen: z.literal('on').optional(),
      // Where in the list to return to
      at: titleId.optional(),
    })
    .transform(({ viewer, only, everyone, seen, ...form }) => ({
      ...form,
      slugs: everyone ? slugs : only ? [only] : [...new Set(viewer)],
      seen: seen !== undefined,
    }))
    .refine((form) => form.slugs.length > 0, { error: 'An audience needs at least one viewer' });
}

const style = `
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 40rem; padding: 0 12px; }
  .remaining { position: sticky; top: 0; background: Canvas; padding: 8px 0; margin: 0; font-weight: 600; }
  ul { list-style: none; padding: 0; }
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

function TitleEntry({
  entry,
  viewers,
  at,
  hint,
  date,
}: {
  entry: Entry;
  viewers: Page['viewers'];
  at: string | undefined;
  hint: string;
  date: Intl.DateTimeFormat;
}) {
  const { titleId: id, audience } = entry;
  const everyone = audience.length === viewers.length;
  const combination = !everyone && audience.length > 1;
  const marked = (on: boolean) => (on ? 'on' : undefined);
  const names = viewers.filter((viewer) => audience.includes(viewer.id)).map((viewer) => viewer.name);
  return (
    <li id={id}>
      <div class="title">
        <img src={posterUrl(id)} alt="" width="72" height="108" loading="lazy" referrerpolicy="no-referrer" />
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
            {hint}: {everyone ? 'Everyone' : names.join(', ')}
            {entry.seen && ' · Seen before'}
          </p>
        </div>
      </div>
      <form method="post" action="label">
        <input type="hidden" name="title" value={id} />
        {at && <input type="hidden" name="at" value={at} />}
        <label class="seen">
          <input type="checkbox" name="seen" checked={entry.seen} /> Seen before
        </label>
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

export function LabelPage({ viewers, unlabelled, labelled, date }: Page & { date: Intl.DateTimeFormat }) {
  return (
    <>
      <style>{raw(style)}</style>
      <p class="remaining">
        <span id="remaining">{unlabelled.length}</span> to label
      </p>
      <ul>
        {unlabelled.map((entry, index) => (
          // After a tap this entry has moved, so the page returns to the one that takes its place
          <TitleEntry
            entry={entry}
            viewers={viewers}
            at={(unlabelled[index + 1] ?? unlabelled[index - 1])?.titleId}
            hint="Guess"
            date={date}
          />
        ))}
      </ul>
      <h2 id="labelled">Labelled ({labelled.length})</h2>
      <ul>
        {labelled.map((entry) => (
          <TitleEntry entry={entry} viewers={viewers} at={entry.titleId} hint="Labelled" date={date} />
        ))}
      </ul>
    </>
  );
}
