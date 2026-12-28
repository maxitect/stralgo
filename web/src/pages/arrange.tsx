import type { homeRowChangeSchema, homeRowsPageSchema } from '@schema/home-rows';
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';

type Board = z.infer<typeof homeRowsPageSchema>;
type Row = Board['rows'][number];
type Change = z.input<typeof homeRowChangeSchema>;

function Upgrade({ upgrade, busy, done }: { upgrade: Board['upgrade']; busy: boolean; done: () => void }) {
  const { needed, lacks, renamed, reordered } = upgrade;
  return (
    <section aria-labelledby="upgrade" className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h2 id="upgrade">In Stremio</h2>
      {!needed ? (
        <p>Stremio has these rows. A row turned off here is empty there, so it disappears by itself.</p>
      ) : (
        <>
          <p className="font-semibold">Install the addon again in Stremio, once you have made all your changes.</p>
          {lacks.length > 0 && <p>Stremio still lacks: {lacks.join(', ')}.</p>}
          {renamed.length > 0 && <p>Stremio has old names for: {renamed.join(', ')}.</p>}
          {reordered && <p>The order has changed.</p>}
        </>
      )}
      <p className="text-sm text-muted-foreground">
        Stremio may put new rows last until you sign out of it and in again. A sign-out can end the connection of this app to
        your Stremio account: if it does, connect again under Is it working?
      </p>
      {needed && (
        <Button variant="answer" className="min-[900px]:self-start min-[900px]:px-8" disabled={busy} onClick={done}>
          I have installed it again
        </Button>
      )}
    </section>
  );
}

type ItemProps = { row: Row; first: boolean; last: boolean; busy: boolean; send: (change: Change) => void };

function Item({ row, first, last, busy, send }: ItemProps) {
  const { id, title, on, titles, why } = row;
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 text-base break-words">{title}</h2>
        <Button
          variant="outline"
          size="icon"
          className="size-11"
          aria-label={`Move ${title} up`}
          disabled={busy || first}
          onClick={() => send({ change: 'move', id, by: -1 })}
        >
          <ArrowUpIcon aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-11"
          aria-label={`Move ${title} down`}
          disabled={busy || last}
          onClick={() => send({ change: 'move', id, by: 1 })}
        >
          <ArrowDownIcon aria-hidden="true" />
        </Button>
        <Button
          variant={on ? 'default' : 'outline'}
          className="min-h-11 w-16"
          role="switch"
          aria-checked={on}
          aria-label={`Show ${title}`}
          disabled={busy || (!on && !!why)}
          onClick={() => send({ change: 'show', id, on: !on })}
        >
          {on ? 'On' : 'Off'}
        </Button>
      </div>
      {why && <p className="text-sm text-muted-foreground">{why}</p>}
      {titles.length > 0 && (
        <ul className="grid grid-cols-6 gap-1.5">
          {titles.map(({ titleId, name, poster }) => (
            <li key={titleId}>
              <Poster src={poster} name={name} className="aspect-2/3 w-full object-cover" />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function ArrangePage() {
  const { data, failed, reload } = useLoad<Board>('/api/home-rows');
  // What a change answered with stands until the page is read again
  const [changed, setChanged] = useState<Board>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const board = changed ?? data;
  const send = async (change: Change) => {
    setBusy(true);
    const sent = await postJson<Board>('/api/home-rows', change);
    setError(sent.ok ? undefined : sent.error);
    if (sent.ok) setChanged(sent.data);
    else if (await reload()) setChanged(undefined);
    setBusy(false);
  };
  return (
    <Page wide className="min-[900px]:max-w-3xl">
      <h1>Choose the rows</h1>
      <p>
        The rows of the TV’s home board, from the top. Each all-time favourite on Tastes can have a row of its own: it is off
        until you turn it on.
      </p>
      {!board && <Loading failed={failed} retry={reload} />}
      {board && (
        <>
          <Upgrade upgrade={board.upgrade} busy={busy} done={() => void send({ change: 'installed' })} />
          {error && <Notice bad>{error}</Notice>}
          <ol className="flex flex-col gap-3">
            {board.rows.map((row, index) => (
              <Item
                key={row.id}
                row={row}
                // A row that is on passes those that are off
                first={!board.rows.slice(0, index).some((other) => other.on || !row.on)}
                last={!board.rows.slice(index + 1).some((other) => other.on || !row.on)}
                busy={busy}
                send={(change) => void send(change)}
              />
            ))}
          </ol>
        </>
      )}
    </Page>
  );
}
