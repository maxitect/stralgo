import type { errorSchema } from '@schema/accounts';
import type { settingsRefusedSchema } from '@schema/settings';
import type { z } from 'zod';

/** Where the sign-in page leads back to. */
export const signInAddress = () => `/sign-in?${new URLSearchParams({ next: location.pathname })}`;

async function answer<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Reads from the API. A session that is over leads to signing in. */
export async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (response.status === 401) location.assign(signInAddress());
  if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
  return answer<T>(response);
}

/** `refused` when the server said no, so that sending the same again changes nothing. */
export type Sent<T> = { ok: true; data: T } | { ok: false; error: string; refused: boolean; fields?: Record<string, string> };

/** Sends a form to the API. A refusal comes back as the sentence to show. A session that is over leads to signing in. */
export const postJson = <T = void>(path: string, body: unknown = {}) =>
  post<T>(path, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** As `postJson`, for a form with a file. */
export const postForm = <T = void>(path: string, body: FormData) => post<T>(path, { body });

async function post<T>(path: string, init: RequestInit): Promise<Sent<T>> {
  try {
    const response = await fetch(path, { method: 'POST', ...init });
    if (response.ok) return { ok: true, data: await answer<T>(response) };
    const said = (await response.json().catch(() => null)) as
      | (z.infer<typeof errorSchema> & { errors?: z.infer<typeof settingsRefusedSchema>['errors'] })
      | null;
    // A wrong password is a 401 too, but one that says so
    if (response.status === 401 && !said) location.assign(signInAddress());
    return { ok: false, error: said?.error ?? 'That did not work. Try again.', refused: response.status < 500, fields: said?.errors };
  } catch {
    return { ok: false, error: 'The server did not answer. Try again.', refused: false };
  }
}
