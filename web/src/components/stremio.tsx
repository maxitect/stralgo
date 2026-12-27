import type { checkSchema, stremioSchema } from '@schema/stremio';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { QrCode } from '@/components/qr';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';

type Data = z.infer<typeof stremioSchema>;
type Attempt = NonNullable<Data['attempt']>;

const POLL_MS = 3000;

/** The password again, asked for once the button was tapped. */
function WithPassword({ label, about, send }: { label: string; about: string; send: (password: string) => Promise<string | undefined> }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const id = `stremio-password-${label.toLowerCase()}`;
  if (!open) {
    return (
      <Button variant="answer" className="self-start px-6" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }
  return (
    <form
      className="flex w-full flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setSending(true);
        void send(password).then((failed) => {
          setError(failed);
          setSending(false);
          if (!failed) {
            setPassword('');
            setOpen(false);
          }
        });
      }}
    >
      <p className="text-sm">{about}</p>
      <Label htmlFor={id}>Your password, again</Label>
      <Input
        id={id}
        type="password"
        autoComplete="current-password"
        autoFocus
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <div className="flex gap-2">
        <Button type="submit" variant="answer" className="px-6" disabled={sending}>
          {label}
        </Button>
        <Button
          type="button"
          variant="quiet"
          onClick={() => {
            setPassword('');
            setError(undefined);
            setOpen(false);
          }}
        >
          Not now
        </Button>
      </div>
      {error && <Notice bad>{error}</Notice>}
    </form>
  );
}

function Approve({ attempt }: { attempt: Extract<Attempt, { state: 'waiting' }> }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p>
        Open the link, or scan the picture with your phone, and approve it in the household’s Stremio account. The code
        there must be this one.
      </p>
      <p className="font-mono text-3xl font-bold tracking-widest">{attempt.code}</p>
      <Button asChild variant="answer" className="px-6">
        <a href={attempt.link} target="_blank" rel="noopener noreferrer">
          Open Stremio’s page
        </a>
      </Button>
      <QrCode text={attempt.link} label="QR code of the same link" />
      <p role="status" className="text-sm font-semibold">
        Waiting for you to approve it.
      </p>
    </div>
  );
}

/** _Connect_, _Reconnect_ and _Disconnect_ (SPEC §8.3). `refused`: Stremio no longer takes the key. */
export function StremioConnection({ refused, changed }: { refused: boolean; changed: () => void }) {
  const { data, failed, reload } = useLoad<Data>('/api/stremio');
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  const state = data?.attempt?.state;

  const finish = () => {
    setDone(true);
    void reload();
    changed();
  };

  useEffect(() => {
    if (state !== 'waiting') return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const sent = await postJson<z.infer<typeof checkSchema>>('/api/stremio/check');
      if (stopped) return;
      if (sent.ok && sent.data.state === 'connected') return finish();
      if (sent.ok && sent.data.state === 'another') return void reload();
      if (!sent.ok && sent.refused) {
        setError(sent.error);
        return void reload();
      }
      timer = setTimeout(() => void check(), POLL_MS);
    };
    timer = setTimeout(() => void check(), POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // `finish` is new at each render, and the checking must not start again with it
  }, [state, reload]);

  if (!data) return <Loading failed={failed} retry={reload} />;

  const post = async (path: string, body?: unknown) => {
    setError(undefined);
    setDone(false);
    const sent = await postJson(`/api/stremio/${path}`, body);
    if (sent.ok) await reload();
    return sent.ok ? undefined : sent.error;
  };
  const { connected, environment, unreadable, firstJobsCost, attempt } = data;
  const hasKey = !!connected || environment;

  return (
    <div className="flex flex-col items-start gap-3">
      {done && (
        <p role="status" className="font-semibold">
          Connected. The library is read next.
        </p>
      )}
      <p className="text-sm">
        {unreadable
          ? 'The stored key cannot be read, which happens after AUTH_SECRET changes. Connect again.'
          : connected
            ? `Connected here on ${connected}.`
            : environment
              ? 'Using the key set on the server. Connecting here takes its place.'
              : 'Not connected.'}
      </p>
      {error && <Notice bad>{error}</Notice>}
      {!attempt && (
        <>
          <WithPassword
            label={hasKey || refused ? 'Reconnect' : 'Connect'}
            about={
              'It shows a code to approve in Stremio. No Stremio password is typed here.' +
              (firstJobsCost ? ` Once connected, the first jobs run by themselves. One is paid: ${firstJobsCost}` : '')
            }
            send={(password) => post('connect', { password })}
          />
          {connected && (
            <WithPassword
              label="Disconnect"
              about={
                'This forgets the key here. It signs nothing out at Stremio.' +
                (environment ? ' The key set on the server is then used again.' : '')
              }
              send={(password) => post('disconnect', { password })}
            />
          )}
        </>
      )}
      {attempt?.state === 'waiting' && <Approve attempt={attempt} />}
      {attempt?.state === 'another' && (
        <>
          <Notice bad>
            Only {attempt.shared} of the {attempt.stored} titles stored here were added in that account. It looks like
            another account, and its history would be mixed with the one stored.
          </Notice>
          <Button
            variant="answer"
            className="px-6"
            onClick={() => void post('confirm').then((failure) => (failure ? setError(failure) : finish()))}
          >
            Use this account anyway
          </Button>
        </>
      )}
      {attempt && (
        <Button variant="quiet" onClick={() => void post('cancel')}>
          Cancel
        </Button>
      )}
    </div>
  );
}
