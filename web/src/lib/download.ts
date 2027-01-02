import type { errorSchema } from '@schema/accounts';
import type { z } from 'zod';
import { signInAddress } from './api';

/** Asks for a file with a form, and has the browser save it. Returns what to say when it did not work. */
export async function save(path: string, body: unknown, name: string): Promise<string | undefined> {
  try {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (response.status === 401) {
      location.assign(signInAddress());
      return undefined;
    }
    if (!response.ok) {
      const said = (await response.json().catch(() => null)) as z.infer<typeof errorSchema> | null;
      return said?.error ?? 'That did not work. Try again.';
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? name;
    link.click();
    // Not at once: some browsers read the address after the click has returned
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    return undefined;
  } catch {
    return 'The server did not answer. Try again.';
  }
}
