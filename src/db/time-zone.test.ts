import { describe, expect, it } from 'vitest';
import { useTestDb } from './test-db.js';
import { assertTimeZone } from './time-zone.js';

useTestDb();

describe('assertTimeZone', () => {
  it.each(['UTC', 'Europe/London', 'europe/london'])('accepts "%s"', async (timezone) => {
    await expect(assertTimeZone(timezone)).resolves.toBeUndefined();
  });

  it('names the field and the value of a zone PostgreSQL does not list', async () => {
    await expect(assertTimeZone('Europe/Atlantis')).rejects.toThrow('timezone "Europe/Atlantis"');
  });
});
