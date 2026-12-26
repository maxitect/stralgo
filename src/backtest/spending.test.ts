import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spendingLedger } from './spending.js';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'spending-'));
});
afterEach(() => rmSync(folder, { recursive: true }));

// A new ledger each time, as after a restart
const ledger = () => spendingLedger(join(folder, 'ledger.jsonl'), 13);

/** A stand-in for the paid API: it is reached only after the ledger agrees. */
function pay(send: () => void, run: string, most: number) {
  ledger().reserve(run, most);
  send();
}

it('stops before a call that could pass the limit, also after a restart', () => {
  const send = vi.fn();
  pay(send, 'a', 6);
  pay(send, 'b', 6.5);
  expect(() => pay(send, 'c', 0.51)).toThrow('Stopped: c could cost $0.51, and $12.50 of $13');
  expect(send).toHaveBeenCalledTimes(2);
  pay(send, 'd', 0.5);
  expect(() => pay(send, 'e', 0.01)).toThrow('Stopped');
  expect(send).toHaveBeenCalledTimes(3);
});

it('counts the real cost once it is known', () => {
  ledger().reserve('a', 12);
  ledger().settle('a', 2);
  expect(ledger().total()).toBe(2);
  ledger().reserve('b', 11);
  expect(ledger().total()).toBe(13);
});

it('never pays for a run twice, and settles none twice', () => {
  ledger().reserve('a', 1);
  expect(() => ledger().reserve('a', 1)).toThrow('already');
  ledger().settle('a', 0.5);
  expect(() => ledger().settle('a', 0.1)).toThrow('no open reservation');
  expect(() => ledger().reserve('a', 1)).toThrow('already');
});

it('refuses a cost that is not a number', () => {
  expect(() => ledger().reserve('a', NaN)).toThrow('Stopped');
});
