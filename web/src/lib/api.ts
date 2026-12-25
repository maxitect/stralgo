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

export type Sent<T> = { ok: true; data: T } | { ok: false; error: string };

/** Sends a form to the API. A refusal comes back as the sentence to show. */
export async function postJson<T = void>(path: string, body: unknown = {}): Promise<Sent<T>> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.ok) return { ok: true, data: await answer<T>(response) };
    const said = (await response.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, error: said?.error ?? 'That did not work. Try again.' };
  } catch {
    return { ok: false, error: 'The server did not answer. Try again.' };
  }
}
