import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { createAuth } from '../auth/auth.js';
import { MAX_PASSWORD, MIN_PASSWORD } from '../auth/limits.js';
import { listAccounts } from '../db/accounts.js';
import { loadAuthSecret } from '../env.js';
import type { HouseholdDb } from '../db/index.js';

/** One line from the terminal, not shown as it is typed, or from whatever is piped in. */
export async function readPassword(prompt: string): Promise<string> {
  const terminal = process.stdin.isTTY;
  const hidden = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output: hidden, terminal });
  // After the interface has taken the terminal's echo away, so that nothing typed at the prompt is shown
  if (terminal) process.stdout.write(prompt);
  try {
    for await (const line of lines) return line;
    return '';
  } finally {
    lines.close();
    if (terminal) process.stdout.write('\n');
  }
}

/** Sets a new password for the admin and signs the account out everywhere (deploy/README.md). */
export async function adminPassword(db: HouseholdDb, read = readPassword): Promise<void> {
  const account = (await listAccounts(db)).find(({ role }) => role === 'admin');
  if (!account) throw new Error('There is no admin account yet: open the pages and use the code in the log of the app');
  await setPassword(account, read);
}

/** Asks for a new password for the account, and signs it out everywhere. */
export async function setPassword(account: { id: string; username: string }, read: typeof readPassword): Promise<void> {
  const password = await read(`New password for ${account.username}: `);
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    throw new Error(`A password is ${MIN_PASSWORD} to ${MAX_PASSWORD} characters. Nothing was changed`);
  }
  const context = await createAuth(loadAuthSecret())(true).auth.$context;
  await context.internalAdapter.updatePassword(account.id, await context.password.hash(password));
  await context.internalAdapter.deleteUserSessions(account.id);
  console.log(`The password of ${account.username} is changed`);
}
