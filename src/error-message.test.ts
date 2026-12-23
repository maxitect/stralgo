import { DrizzleQueryError } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorMessage } from './error-message.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('errorMessage', () => {
  it("gives a failed query's reason and leaves out its parameters", () => {
    const error = new DrizzleQueryError('insert into "titles" values ($1)', ['Marker'], new Error('duplicate key'));
    expect(errorMessage(error)).toBe('Failed query: insert into "titles" values ($1): duplicate key');
  });

  it('does not repeat a cause the message already quotes', () => {
    expect(errorMessage(new Error('Cannot read file: ENOENT', { cause: new Error('ENOENT') }))).toBe(
      'Cannot read file: ENOENT',
    );
  });

  it('stops at a circular cause', () => {
    const error = new Error('loop');
    error.cause = error;
    expect(errorMessage(error)).toBe('loop');
  });

  it('redacts secrets, in causes and URL-encoded too', () => {
    vi.stubEnv('DATABASE_URL', 'postgres://alex:p%40ss@db:5432/stralgo');
    vi.stubEnv('STREMIO_AUTH_KEY', 'auth/key=');
    const error = new Error('GET /?key=auth%2Fkey%3D failed', {
      cause: new Error('auth/key= p@ss postgres://alex:p%40ss@db:5432/stralgo postgres://sam:other@db/x https://sam:other@host/x'),
    });
    expect(errorMessage(error)).toBe(
      'GET /?key=<redacted> failed: <redacted> <redacted> <redacted> <redacted> https://<redacted>@host/x',
    );
  });

  it('accepts a value that is not an error', () => {
    expect(errorMessage('stopped')).toBe('stopped');
  });
});
