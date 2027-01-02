import type { pairingSchema, triedSchema, tvsSchema } from '@schema/tv';
import { type FormEvent, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { postJson } from '@/lib/api';
import { pairingWords, trialSteps } from '@/lib/tv-words';
import { useLoad } from '@/lib/use-load';
import type { Tv } from '@/lib/use-tvs';

type Pairing = z.infer<typeof pairingSchema>;
type Tried = z.infer<typeof triedSchema>;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Pairs a TV: its address, then a yes with its remote. */
function Pair({ again, reload }: { again?: Tv; reload: () => Promise<unknown> }) {
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const [busy, setBusy] = useState(false);
  const pair = async (address: string, name: string) => {
    setBusy(true);
    setSaid({ text: 'Looking for the TV…' });
    let sent = await postJson<Pairing>('/api/tv/pair', { address, name });
    while (sent.ok && sent.data.state === 'asking') {
      setSaid({ text: 'The TV asks whether to allow this. Choose yes with its remote.' });
      await pause(1500);
      sent = await postJson<Pairing>('/api/tv/pair/check');
    }
    if (!sent.ok) setSaid({ text: sent.error, bad: true });
    else if (sent.data.state === 'paired') {
      setSaid({ text: `${name} is paired. Now try it.` });
      await reload();
    } else if (sent.data.state !== 'asking') setSaid({ text: pairingWords[sent.data.state], bad: true });
    setBusy(false);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void pair(String(form.get('address')).trim(), String(form.get('name')).trim());
  };
  if (again) {
    return (
      <>
        <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void pair(again.address!, again.name)}>
          Pair again
        </Button>
        {said && <div className="basis-full"><Notice bad={said.bad}>{said.text}</Notice></div>}
      </>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 border-t pt-3">
      <h3 className="font-semibold">Pair a TV</h3>
      <div className="flex flex-col gap-1">
        <label htmlFor="tv-name" className="font-semibold">
          Name
        </label>
        <Input id="tv-name" name="name" required maxLength={60} placeholder="Living room" autoComplete="off" />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="tv-address" className="font-semibold">
          Address
        </label>
        <Input id="tv-address" name="address" required maxLength={15} inputMode="decimal" placeholder="192.168.1.20" autoComplete="off" aria-describedby="tv-address-hint" />
        <span id="tv-address-hint" className="text-sm text-muted-foreground">
          Four numbers, from the network settings of the TV. Let the router give it the same one each time.
        </span>
      </div>
      {said && <Notice bad={said.bad}>{said.text}</Notice>}
      <Button type="submit" disabled={busy} className="min-[900px]:self-start min-[900px]:px-8">
        Pair
      </Button>
    </form>
  );
}

/** Opens a film on the TV, says how far it got, and asks for what a TV does not say: whether the title showed. */
function Try({ tv, reload }: { tv: Tv; reload: () => Promise<unknown> }) {
  const [tried, setTried] = useState<Tried>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setTried(undefined);
    const sent = await postJson<Tried>('/api/tv/try', { tv: tv.id });
    setError(sent.ok ? undefined : sent.error);
    if (sent.ok) setTried(sent.data);
    setBusy(false);
  };
  const saw = async (title: boolean) => {
    setBusy(true);
    const sent = await postJson('/api/tv/saw', { tv: tv.id, title });
    setError(sent.ok ? undefined : sent.error);
    if (sent.ok) setTried(undefined);
    await reload();
    setBusy(false);
  };
  return (
    <>
      <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void run()}>
        {busy && !tried ? 'Trying…' : 'Try it'}
      </Button>
      {(tried || error) && (
        <div className="flex basis-full flex-col gap-2">
          {tried && (
            <div role="status">
              <ol className="flex flex-col gap-1 text-sm">
                {trialSteps(tried).map(({ text, worked }) => (
                  <li key={text}>
                    <strong>{worked ? 'Yes' : 'No'}:</strong> {text}
                  </li>
                ))}
                {tried.said && <li className="break-words text-muted-foreground">The TV’s reason: {tried.said}</li>}
              </ol>
            </div>
          )}
          {tried?.state === 'title' && (
            <>
              <p className="text-sm">Does the TV show the page of “{tried.title}”?</p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" className="min-h-11 flex-1" disabled={busy} onClick={() => void saw(true)}>
                  Yes
                </Button>
                <Button type="button" variant="outline" className="min-h-11 flex-1" disabled={busy} onClick={() => void saw(false)}>
                  No, only Stremio
                </Button>
              </div>
            </>
          )}
          {error && <Notice bad>{error}</Notice>}
        </div>
      )}
    </>
  );
}

const seen = ({ opensTitles }: Tv) =>
  opensTitles === null
    ? 'Try it, to see whether it opens titles. Until you say that it does, a title opened there is also put first in your household’s row on the TV.'
    : opensTitles
      ? 'Opens the title’s page.'
      : 'Opens Stremio alone, and the title is put first in your household’s row.';

function OneTv({ tv, reload }: { tv: Tv; reload: () => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  const send = async (path: string, body: object) => {
    const sent = await postJson(path, { tv: tv.id, ...body });
    setError(sent.ok ? undefined : sent.error);
    await reload();
  };
  const rename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send('/api/tv/rename', { name: String(new FormData(event.currentTarget).get('name')) });
  };
  return (
    <li className="flex flex-col gap-2 border-t pt-3">
      <form onSubmit={rename} className="flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label htmlFor={`tv-${tv.id}`} className="font-semibold">
            Name
          </label>
          <Input key={tv.name} id={`tv-${tv.id}`} name="name" required maxLength={60} defaultValue={tv.name} autoComplete="off" />
        </div>
        <Button type="submit" variant="outline" className="min-h-11">
          Rename
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">
        {tv.address}. {seen(tv)}
      </p>
      {!tv.encrypted && (
        <p className="text-sm">
          <strong>Not encrypted:</strong> this TV was paired without encryption, as older ones are. Another device in your
          home network could listen in, and then open things on the TV too. If the TV is a newer one, remove it and pair it
          again.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Try tv={tv} reload={reload} />
        <Pair again={tv} reload={reload} />
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void send('/api/tv/remove', {})}>
          Remove
        </Button>
      </div>
      {error && <Notice bad>{error}</Notice>}
    </li>
  );
}

/** The TVs a title can be opened on (SPEC §8.3), on _Settings_. */
export function Tvs() {
  const { data, failed, reload } = useLoad<z.infer<typeof tvsSchema>>('/api/tv');
  if (data && !data.offered) return null;
  return (
    <section aria-labelledby="tvs" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 id="tvs">TVs</h2>
      <p className="text-sm text-muted-foreground">
        An LG TV with webOS can open a title from its page in this app. The server must be in the same home. Everybody with
        an account can then open titles there.
      </p>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        <>
          {data.tvs.length > 0 && (
            <ul className="flex flex-col gap-3">
              {data.tvs.map((tv) => (
                <OneTv key={tv.id} tv={tv} reload={reload} />
              ))}
            </ul>
          )}
          <Pair reload={reload} />
        </>
      )}
    </section>
  );
}
