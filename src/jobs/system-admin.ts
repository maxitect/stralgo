import { hashOfCode, LINK_DAYS, linkExpiry, newLinkCode } from '../auth/link-code.js';
import { findSystemAdmin, listAccounts, removeSystemAdmin, saveSystemLink } from '../db/accounts.js';
import { FIRST_HOUSEHOLD, householdDb, SYSTEM_ROLE } from '../db/index.js';
import { readHouseholds } from '../db/system.js';
import { assertSeveralHouseholds } from '../env.js';
import { errorMessage } from '../error-message.js';
import { readPassword, setPassword } from './admin-password.js';

const usage = 'Usage: system-admin [--remove]';

/** Its pages read through a role that a restricted database user may not have been able to make. */
async function assertRole(): Promise<void> {
  await readHouseholds().catch((error: unknown) => {
    throw new Error(
      `The pages of the system admin cannot read the database as "${SYSTEM_ROLE}" (${errorMessage(error instanceof Error && error.cause ? error.cause : error)}). ` +
        "Run 'job migrate', which makes that role or says how to. Nothing was changed",
    );
  });
}

/**
 * The account that runs the instance and belongs to no household (SPEC §8.3). With none, prints the link that makes it.
 * With one, sets a new password. `--remove` takes it away, and the first household's admin has all of it again.
 */
export async function systemAdmin(args: string[], read = readPassword, now = new Date()): Promise<void> {
  const remove = args[0] === '--remove';
  if (args.length > (remove ? 1 : 0)) throw new Error(usage);
  if (!remove) assertSeveralHouseholds();
  const account = await findSystemAdmin();
  if (remove) {
    await removeSystemAdmin();
    return console.log(account ? 'The system admin is gone. The admin of your household runs the server again.' : 'There is no system admin. An open link, if there was one, no longer works.');
  }
  if (account) return setPassword(account, read);
  // `/setup` makes that one, and is for whoever has just put the server up
  if (!(await listAccounts(householdDb(FIRST_HOUSEHOLD))).some(({ role }) => role === 'admin')) {
    throw new Error('The first household has no admin yet: open the pages and use the code in the log of the app');
  }
  await assertRole();
  const code = newLinkCode();
  await saveSystemLink({ codeHash: hashOfCode(code), expiresAt: linkExpiry(now) });
  console.log(`Open this link and choose a name and a password. It works once, for ${LINK_DAYS} days, and is shown this once:\n  https://<this server>/system/join#${code}`);
}
