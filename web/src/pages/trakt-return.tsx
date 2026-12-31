import type { traktConnectedSchema, traktRefusedSchema, traktReturnSchema } from '@schema/outside';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Bare } from '@/components/shell';

type Refused = z.infer<typeof traktRefusedSchema>;

const GONE = 'This sign-in has run out. Start again.';
const SIGNED_OUT =
  'This window is not signed in to stralgo, so nothing was connected. Go back to stralgo, open Other services and choose “Use a code instead”.';

/** What Trakt added to the address, taken out of it at once: it goes on in the body of a post alone. */
function takeReply(): z.infer<typeof traktReturnSchema> | undefined {
  const query = new URLSearchParams(location.search);
  history.replaceState(null, '', location.pathname);
  const state = query.get('state');
  return state ? { state, code: query.get('code') ?? undefined } : undefined;
}

/** Sends it on once. A redirect to sign in is not followed: the sign-in would belong to another session. */
async function finish(): Promise<Refused | z.infer<typeof traktConnectedSchema>> {
  const reply = takeReply();
  if (!reply) return { error: GONE };
  try {
    const response = await fetch('/api/outside/trakt/return', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reply),
    });
    if (response.status === 401) return { error: SIGNED_OUT };
    return (await response.json()) as Refused | z.infer<typeof traktConnectedSchema>;
  } catch {
    return { error: 'The server did not answer. Start again.' };
  }
}

let sent: ReturnType<typeof finish> | undefined;

/** `/trakt/return`: where Trakt sends the browser back to (SPEC §8.3). */
export function TraktReturnPage() {
  const [refused, setRefused] = useState<Refused>();
  useEffect(() => {
    void (sent ??= finish()).then((outcome) => {
      if ('error' in outcome) setRefused(outcome);
      else location.replace(`/outside/${outcome.slug}`);
    });
  }, []);
  return (
    <Bare>
      <h1>Trakt</h1>
      {!refused ? (
        <p className="text-muted-foreground">Connecting…</p>
      ) : (
        <>
          <Notice bad>{refused.error}</Notice>
          <a href={refused.slug ? `/outside/${refused.slug}` : '/outside'} className="inline-flex min-h-11 items-center self-start underline underline-offset-3">
            Try again
          </a>
        </>
      )}
    </Bare>
  );
}
