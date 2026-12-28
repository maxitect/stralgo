import { describe, expect, it } from 'vitest';
import { databaseName, isWorkerDatabase, isWorkerOf, testDatabaseUrl, workerDatabaseUrl } from './test-databases.js';

const configured = 'postgres://alex:pw@localhost:5433/stralgo?sslmode=disable';

describe('the database of a worker', () => {
  it.each([1, 2, 5, 10, 64])('is a test database of its own for each of %i workers', (workers) => {
    const names = Array.from({ length: workers }, (_, index) => databaseName(workerDatabaseUrl(configured, `${index + 1}`)));
    expect(new Set(names).size).toBe(workers);
    for (const name of names) {
      expect(name).toMatch(/^stralgo_test_[1-9]\d*$/);
      expect(isWorkerDatabase(name)).toBe(true);
      expect(isWorkerOf(name, 'stralgo_test')).toBe(true);
    }
  });

  it('is on the same server, with the same settings', () => {
    expect(workerDatabaseUrl(configured, '3')).toBe('postgres://alex:pw@localhost:5433/stralgo_test_3?sslmode=disable');
  });

  it.each([undefined, '', '0', '-1', '1.5', 'x', '1000'])('is made for no worker numbered %j', (worker) => {
    expect(() => workerDatabaseUrl(configured, worker)).toThrow("Not a worker's number");
  });

  // PostgreSQL keeps 63 bytes of a name: a longer one would be another database's
  it.each(['a'.repeat(63), 'a'.repeat(55), 'é'.repeat(28)])('is made for no database named %s', (name) => {
    const url = `postgres://localhost/${name}`;
    expect(() => testDatabaseUrl(url)).toThrow('too long to test beside');
    expect(() => workerDatabaseUrl(url, '1')).toThrow('too long to test beside');
  });

  it.each(['a'.repeat(54), 'é'.repeat(27)])('fits for the longest name allowed, %s', (name) => {
    const url = `postgres://localhost/${encodeURIComponent(name)}`;
    expect(Buffer.byteLength(databaseName(testDatabaseUrl(url)))).toBeLessThanOrEqual(63);
    const worker = databaseName(workerDatabaseUrl(url, '999'));
    expect(worker).toBe(`${name}_test_999`);
    expect(Buffer.byteLength(worker)).toBeLessThanOrEqual(63);
  });

  it.each(['stralgo', 'stralgo_test', 'stralgo_t119', 'stralgo_t119_test', 'postgres', 'stralgo_test_', 'stralgo_test_0'])(
    'is never %s',
    (name) => expect(isWorkerDatabase(name)).toBe(false),
  );

  // What a run drops at its start and its end
  it('is dropped by the run that shares its test database and by no other', () => {
    const test = databaseName(testDatabaseUrl('postgres://localhost/stralgo_t1'));
    expect(isWorkerOf('stralgo_t1_test_2', test)).toBe(true);
    for (const name of ['stralgo', 'stralgo_t1', 'stralgo_t1_test', 'stralgo_t10_test_2', 'stralgo_t1_test_2_old', 'stralgo_test_1']) {
      expect(isWorkerOf(name, test)).toBe(false);
    }
  });
});
