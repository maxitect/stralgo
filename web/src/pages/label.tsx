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
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { useShown } from '../deck/use-shown';

type Data = z.infer<typeof labelPageSchema>;
type Entry = Data['unlabelled'][number];
type Save = (entry: Entry, viewers: string[] | undefined, seen: boolean) => void;

const SEEN = 'Already seen before Stremio';

const Facts = ({ entry }: { entry: Entry }) => (
  <span className="block text-sm text-muted-foreground">
    {[entry.type === 'series' ? 'Series' : 'Film', entry.year].filter(Boolean).join(' · ')}
    <br />
    {entry.engagement}
    {entry.lastWatched && ` · last watched ${entry.lastWatched}`}
  </span>
);

type QuestionProps = {
  entry: Entry;
  viewers: Data['viewers'];
  busy: boolean;
  save: Save;
  later: (() => void) | undefined;
};

/** A title nobody has labelled, asked about as Home asks. */
function Question({ entry, viewers, busy, save, later }: QuestionProps) {
  const [seen, setSeen] = useState(false);
  const { heading, tap } = useShown(entry.titleId);
  return (
    <section aria-label="To label" className="flex flex-col gap-3">
      <div className="flex items-end gap-4">
        <Poster src={entry.poster} name="" className="aspect-2/3 w-32 shrink-0 object-cover" />
        <div className="min-w-0">
          <h2 ref={heading} tabIndex={-1} className="text-[1.45rem] leading-tight font-bold break-words">
            {entry.name}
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

export function LabelPage() {
  const { data, failed, reload } = useLoad<Data>('/api/label');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  // Put off until the others have been asked about, for as long as the page is open
  const [put, setPut] = useState<string[]>([]);
  if (!data) {
    return (
      <Page>
        <h1>Who watched what</h1>
        <Loading failed={failed} retry={reload} />
      </Page>
    );
  }
  const { viewers, unlabelled, labelled } = data;
  const save: Save = async (entry, slugs, seen) => {
    setBusy(true);
    const sent = await postJson('/api/label', { title: entry.titleId, viewers: slugs, seen });
    if (sent.ok) await reload();
    setSaid(
      sent.ok
        ? { text: `Saved ${entry.name}: ${audienceNames(viewers, slugs ?? entry.audience)}.` }
        : { text: `${entry.name} is not saved. ${sent.error}`, bad: true },
    );
    setBusy(false);
  };
  const later = (entry: Entry) => () => setPut([...put.filter((id) => id !== entry.titleId), entry.titleId]);
  const next =
    unlabelled.find(({ titleId }) => !put.includes(titleId)) ??
    put.map((id) => unlabelled.find(({ titleId }) => titleId === id)).find(Boolean);

  return (
    <Page>
      <h1>Who watched what</h1>
      <p className="text-muted-foreground">
        {unlabelled.length} to label. Tap who watched it. Tick the box only if they had already seen it somewhere else
        before that.
      </p>
      {said && <Notice bad={said.bad}>{said.text}</Notice>}
      {failed && <Loading failed retry={reload} />}
      {next && (
        <Question
          key={next.titleId}
          entry={next}
          viewers={viewers}
          busy={busy}
          save={save}
          later={unlabelled.length > 1 ? later(next) : undefined}
        />
      )}
      <section>
        <h2>Labelled ({labelled.length})</h2>
        <ul>
          {labelled.map((entry) => (
            <li key={entry.titleId} className="flex flex-col gap-2.5 border-b py-4">
              <div className="flex gap-3">
                <Poster src={entry.poster} name="" className="h-18 w-12 shrink-0 object-cover" />
                <span className="min-w-0">
                  <b className="font-semibold">{entry.name}</b>
                  <Facts entry={entry} />
                  <span className="block text-sm">Labelled: {audienceNames(viewers, entry.audience)}</span>
                </span>
              </div>
              <WhoButtons
                viewers={viewers}
                label={`Who watched ${entry.name}?`}
                current={entry.audience}
                disabled={busy}
                choose={(slugs) => save(entry, slugs, entry.seen)}
              />
              <Check checked={entry.seen} disabled={busy} onChange={({ target }) => save(entry, undefined, target.checked)}>
                {SEEN}
                <span className="sr-only">: {entry.name}</span>
              </Check>
            </li>
          ))}
        </ul>
      </section>
    </Page>
  );
}
