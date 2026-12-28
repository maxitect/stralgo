import type { labelPageSchema } from '@schema/label';
import { useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { audienceNames } from '@/components/who';
import { Check, WhoButtons } from '@/components/who-buttons';
import { answered, ratingsStay } from '../who/options';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';
import { useShown } from '../deck/use-shown';
import { ratingText } from '../title/facts';
import { TitleName, TitlePicture } from '../title/links';
import { useOpenTitle } from '../title/openable';

type Data = z.infer<typeof labelPageSchema>;
type Entry = Data['unlabelled'][number];
type Save = (entry: Entry, viewers: string[] | undefined, seen: boolean) => void;

const SEEN = 'Already seen before Stremio';

const Facts = ({ entry }: { entry: Entry }) => (
  <span className="block text-sm text-muted-foreground">
    {[entry.type === 'series' ? 'Series' : 'Film', entry.year, ratingText(entry.rating)].filter(Boolean).join(' · ')}
    <br />
    {entry.engagement}
    {entry.lastWatched && ` · last watched ${entry.lastWatched}`}
  </span>
);

type QuestionProps = {
  open: (id: string) => void;
  entry: Entry;
  viewers: Data['viewers'];
  busy: boolean;
  save: Save;
  later: (() => void) | undefined;
};

/** A title nobody has labelled, asked about as Home asks. */
function Question({ entry, viewers, busy, save, later, open }: QuestionProps) {
  const [seen, setSeen] = useState(false);
  const { heading, tap } = useShown(entry.titleId);
  return (
    // In a wide window it stays in sight, and scrolls by itself where the window is too low for it
    <section
      aria-label="To label"
      className="flex flex-col gap-3 min-[900px]:sticky min-[900px]:top-2.5 min-[900px]:-m-1.5 min-[900px]:max-h-[calc(100dvh-1.25rem)] min-[900px]:overflow-y-auto min-[900px]:p-1.5"
    >
      <div className="flex items-end gap-4">
        <TitlePicture open={() => open(entry.titleId)}>
          <Poster src={entry.poster} name="" className="aspect-2/3 w-32 shrink-0 object-cover min-[900px]:w-48" />
        </TitlePicture>
        <div className="min-w-0">
          <h2 ref={heading} tabIndex={-1} className="text-[1.45rem] leading-tight font-bold break-words">
            <TitleName name={entry.name} open={() => open(entry.titleId)} />
          </h2>
          <Facts entry={entry} />
        </div>
      </div>
      <Check checked={seen} onChange={({ target }) => setSeen(target.checked)}>
        {SEEN}
      </Check>
      <WhoButtons
        viewers={viewers}
        label={`Who watched ${entry.name}?`}
        guess={entry.audience}
        nobody
        disabled={busy}
        tap={tap}
        choose={(slugs) => save(entry, slugs, seen)}
      />
      {later && (
        <Button variant="quiet" className="self-center" disabled={busy} {...tap(later)}>
          Later
        </Button>
      )}
    </section>
  );
}

type LabelledProps = Pick<QuestionProps, 'entry' | 'viewers' | 'busy' | 'save' | 'open'>;

/** A title already answered for, which can be answered again. */
function Labelled({ entry, viewers, busy, save, open }: LabelledProps) {
  return (
    <li className="flex flex-col gap-2.5 border-b py-4">
      <div className="flex gap-3">
        <TitlePicture open={() => open(entry.titleId)}>
          <Poster src={entry.poster} name="" className="h-18 w-12 shrink-0 object-cover" />
        </TitlePicture>
        <span className="min-w-0">
          <TitleName name={entry.name} open={() => open(entry.titleId)} />
          <Facts entry={entry} />
          <span className="block text-sm">Labelled: {audienceNames(viewers, entry.audience)}</span>
              {entry.stays.length > 0 && <span className="block text-sm">{ratingsStay(viewers, entry.stays)}</span>}
        </span>
      </div>
      <WhoButtons
        viewers={viewers}
        label={`Who watched ${entry.name}?`}
        current={entry.audience}
        nobody
        disabled={busy}
        choose={(slugs) => save(entry, slugs, entry.seen)}
      />
      {entry.audience.length > 0 && (
        <Check checked={entry.seen} disabled={busy} onChange={({ target }) => save(entry, undefined, target.checked)}>
          {SEEN}
          <span className="sr-only">: {entry.name}</span>
        </Check>
      )}
    </li>
  );
}

export function LabelPage() {
  const { data, failed, reload } = useLoad<Data>('/api/label');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  // Put off until the others have been asked about, for as long as the page is open
  const [put, setPut] = useState<string[]>([]);
  const title = useOpenTitle();
  if (!data) {
    return (
      <Page wide>
        <h1>Who watched what</h1>
        <Loading failed={failed} retry={reload} />
      </Page>
    );
  }
  const { viewers, unlabelled, labelled } = data;
  const save: Save = async (entry, slugs, seen) => {
    setBusy(true);
    const sent = await postJson('/api/label', { title: entry.titleId, viewers: slugs && answered(slugs), seen });
    if (sent.ok) await reload();
    setSaid(
      sent.ok
        ? { text: `Saved ${entry.name}: ${audienceNames(viewers, slugs ?? entry.audience)}.` }
        : { text: `${entry.name} is not saved. ${sent.error}`, bad: true },
    );
    setBusy(false);
  };
  // Labelled with somebody although nothing shows a watch: a person goes through them, and nothing is changed by itself
  const doubtful = labelled.filter((entry) => entry.unplayed && entry.audience.length);
  const lists: [string, string | undefined, Entry[]][] = [
    ...(doubtful.length
      ? [['Never played or only looked at', 'Answer Nobody for those that no one watched.', doubtful] satisfies [string, string, Entry[]]]
      : []),
    ['Labelled', undefined, labelled.filter((entry) => !doubtful.includes(entry))],
  ];
  const later = (entry: Entry) => () => setPut([...put.filter((id) => id !== entry.titleId), entry.titleId]);
  const next =
    unlabelled.find(({ titleId }) => !put.includes(titleId)) ??
    put.map((id) => unlabelled.find(({ titleId }) => titleId === id)).find(Boolean);

  return (
    // Two columns in a wide window: the one being asked about, which stays in sight, and those done
    <Page wide className="min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start min-[900px]:gap-x-10">
      <h1 className="min-[900px]:col-span-full">Who watched what</h1>
      <p className="text-muted-foreground min-[900px]:col-span-full">
        {unlabelled.length} to label. Tap who watched it. Tick the box only if they had already seen it somewhere else
        before that.
      </p>
      {said && (
        <div className="contents min-[900px]:col-span-full min-[900px]:block">
          <Notice bad={said.bad}>{said.text}</Notice>
        </div>
      )}
      {failed && (
        <div className="contents min-[900px]:col-span-full min-[900px]:flex min-[900px]:flex-col min-[900px]:gap-5">
          <Loading failed retry={reload} />
        </div>
      )}
      {next && (
        <Question
          key={next.titleId}
          open={title.open}
          entry={next}
          viewers={viewers}
          busy={busy}
          save={save}
          later={unlabelled.length > 1 ? later(next) : undefined}
        />
      )}
      <div className={cn('flex flex-col gap-5', next ? 'min-[900px]:col-start-2' : 'min-[900px]:col-span-full')}>
        {lists.map(([heading, about, entries]) => (
          <section key={heading}>
            <h2>
              {heading} ({entries.length})
            </h2>
            {about && <p className="text-muted-foreground">{about}</p>}
            <ul>
              {entries.map((entry) => (
                <Labelled key={entry.titleId} entry={entry} viewers={viewers} busy={busy} save={save} open={title.open} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {title.sheet}
    </Page>
  );
}
