import { useState } from 'react';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';

/** Sends what waits for its day, at once (SPEC §4.4). */
export function StartNow({ reload }: { reload: () => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const start = async () => {
    setSending(true);
    const sent = await postJson('/api/settings/stremio/start');
    setError(sent.ok ? undefined : sent.error);
    await reload();
    setSending(false);
  };
  return (
    <>
      <Button disabled={sending} onClick={() => void start()}>
        Start now
      </Button>
      {error && <Notice bad>{error}</Notice>}
    </>
  );
}
