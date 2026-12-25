const TIMEOUT_MS = 8000;

export type Fetch = typeof fetch;

export class RequestError extends Error {
  constructor(readonly status: number) {
    super('Request failed');
  }
}

export async function request<T>(fetcher: Fetch, path: string, init?: RequestInit): Promise<T> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetcher(path, { ...init, signal: abort.signal });
    if (!response.ok) throw new RequestError(response.status);
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}
