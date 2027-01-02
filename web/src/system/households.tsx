import type { invitationSchema, inviteSchema, limitSchema, removeHouseholdSchema, systemPageSchema, takeBackSchema } from '@schema/system';
import { useState } from 'react';
import type { z } from 'zod';
import { Field, Form } from '@/components/fields';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import { MAX_PASSWORD } from '../../../src/auth/limits';
import { PANEL } from '../pages/status';

type Data = z.infer<typeof systemPageSchema>;
type Household = Data['households'][number];
type Invitation = Data['invitations'][number];
type Reload = () => Promise<unknown>;

const OUTCOMES = { succeeded: 'worked', failed: 'failed', running: 'running', left_out: 'left out, over the limit' };

const usd = (amount: number) => `$${amount.toFixed(2)}`;

function Limit({ household: { id, name, limit }, reload }: { household: Household; reload: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="quiet" className="-ml-2 self-start" aria-label={`Change the limit of ${name}`} onClick={() => setOpen(true)}>
        Change the limit
      </Button>
    );
  }
  const save = async ({ usd: given }: Record<string, string>) => {
    const sent = await postJson('/api/system/limit', { household: id, monthUsd: Number(given) } satisfies z.infer<typeof limitSchema>);
    if (!sent.ok) return sent.error;
    await reload();
    setOpen(false);
    return undefined;
  };
  return (
    <Form send={save}>
      <Field label="Dollars a month, 0 for nothing paid" name="usd" type="number" inputMode="decimal" min="0" step="any" required defaultValue={limit ?? ''} />
      <div className="flex gap-2">
        <Button type="submit" variant="answer" className="px-6" aria-label={`Save the limit of ${name}`}>
          Save
        </Button>
        <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}

/** The end of a household, as its own admin has it on _Settings_. */
function Remove({ household: { id, name }, reload }: { household: Household; reload: Reload }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="quiet" className="-ml-2 self-start" aria-label={`Remove ${name}`} onClick={() => setOpen(true)}>
        Remove
      </Button>
    );
  }
  const remove = async (fields: Record<string, string>) => {
    const sent = await postJson('/api/system/remove', {
      household: id,
      name: fields.name!,
      password: fields.password!,
    } satisfies z.infer<typeof removeHouseholdSchema>);
    if (!sent.ok) return sent.error;
    await reload();
    return undefined;
  };
  return (
    <Form send={remove}>
      <p className="text-sm">
        Tell its people first: they can take a copy on their Settings. This deletes everything of theirs at once and for good, and you
        see nothing of it. Titles stay in the catalogue. The weekly backups hold the household until the last of 8 is replaced.
      </p>
      <Field label={<>Type its name: {name}</>} name="name" required autoCapitalize="none" autoComplete="off" />
      <Field label="Your password, again" name="password" type="password" autoComplete="current-password" required maxLength={MAX_PASSWORD} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive" className="px-6">
          Delete this household
        </Button>
        <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
          Keep it
        </Button>
      </div>
    </Form>
  );
}

function Open({ invitation: { id, name, country, limit, until }, reload, gone }: { invitation: Invitation; reload: Reload; gone: () => void }) {
  const [error, setError] = useState<string>();
  const takeBack = async () => {
    const sent = await postJson('/api/system/invite/back', { id } satisfies z.infer<typeof takeBackSchema>);
    setError(sent.ok ? undefined : sent.error);
    if (!sent.ok) return;
    gone();
    await reload();
  };
  return (
    <li className="flex flex-col gap-1 border-t pt-3">
      <h3 className="font-semibold break-words">{name}</h3>
      <p className="text-sm">
        Invited, and the link is not used yet. {country}, {usd(limit)} a month. It works until {until}.
      </p>
      {error && <Notice bad>{error}</Notice>}
      <Button variant="quiet" className="-ml-2 self-start" aria-label={`Take back the invitation of ${name}`} onClick={() => void takeBack()}>
        Take the invitation back
      </Button>
    </li>
  );
}

type Link = z.infer<typeof invitationSchema>;

function Invite({ usualLimit, reload, link, setLink }: { usualLimit: number; reload: Reload; link: Link | undefined; setLink: (link: Link) => void }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const invite = async (fields: Record<string, string>) => {
    const sent = await postJson<Link>('/api/system/invite', {
      name: fields.name!.trim(),
      country: fields.country!.trim().toUpperCase(),
      monthUsd: Number(fields.usd),
    } satisfies z.infer<typeof inviteSchema>);
    if (!sent.ok) return sent.error;
    setLink(sent.data);
    setCopied(false);
    setOpen(false);
    await reload();
    return undefined;
  };
  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      {link && (
        <div role="status" className="flex flex-col gap-2 rounded-lg border bg-secondary p-3">
          <span className="break-words">
            <b>Send this to {link.name}.</b> Whoever opens it first is its admin. It works once, for 7 days, and is not shown again.
          </span>
          <input
            readOnly
            value={link.url}
            aria-label="Invitation link"
            className="min-h-12 w-full rounded-md border border-input bg-card px-3"
            onFocus={(event) => event.target.select()}
          />
          {/* Only a page of HTTPS or localhost has a clipboard */}
          {navigator.clipboard && (
            <Button variant="answer" onClick={() => void navigator.clipboard.writeText(link.url).then(() => setCopied(true))}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          )}
        </div>
      )}
      {open ? (
        <Form send={invite}>
          <p className="text-sm">
            For people you know: you pay for what their AI features cost, and could read what is kept of them in the server’s files. They
            are told so before they connect anything.
          </p>
          <Field label="What you call the household" name="name" required maxLength={60} autoComplete="off" />
          <Field label="Country, two letters such as GB" name="country" required minLength={2} maxLength={2} autoCapitalize="characters" autoComplete="off" />
          <Field label="Dollars a month, 0 for nothing paid" name="usd" type="number" inputMode="decimal" min="0" step="any" required defaultValue={usualLimit} />
          <div className="flex gap-2">
            <Button type="submit" className="px-6">
              Make a link
            </Button>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </Form>
      ) : (
        <Button variant="answer" className="self-start px-6" onClick={() => setOpen(true)}>
          Invite a household
        </Button>
      )}
    </div>
  );
}

function One({ household, reload }: { household: Household; reload: () => Promise<unknown> }) {
  const { name, spent, limit, atLimit, leftOut, rows, jobs, setUp, removable } = household;
  const failed = jobs.filter((job) => job.failed);
  return (
    <li className="flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0">
      <h3 className="font-semibold break-words">{name}</h3>
      <p className={cn('text-sm', atLimit && 'font-bold')}>
        {usd(spent)} this month{limit === null ? ', with no limit' : ` of ${usd(limit)}`}
        {atLimit && ': nothing paid starts until next month'}.
      </p>
      {!atLimit && leftOut.length > 0 && <p className="text-sm font-bold">The limit had no room for: {leftOut.join(', ')}.</p>}
      {!!limit && (
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
          <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (100 * spent) / limit)}%` }} />
        </div>
      )}
      <p className="text-sm">
        {rows ? `Its last rows are of ${rows}.` : setUp ? 'It has no rows yet.' : 'Not set up yet: its jobs start once its admin connects Stremio.'}
      </p>
      {failed.length > 0 && <p className="text-sm font-bold text-destructive">Failed: {failed.map((job) => `${job.name}, ${job.day}`).join('; ')}.</p>}
      {jobs.length > 0 && (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-3">How each of its jobs last ended</summary>
          <ul className="flex flex-col gap-1">
            {jobs.map((job) => (
              <li key={job.name} className="flex justify-between gap-4 border-t py-1.5">
                <span>{job.name}</span>
                <span className={cn('shrink-0 text-right', job.failed && 'font-bold text-destructive')}>
                  {OUTCOMES[job.outcome]}, {job.day}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="flex flex-col gap-1">
        {limit !== null && <Limit household={household} reload={reload} />}
        {removable && <Remove household={household} reload={reload} />}
      </div>
    </li>
  );
}

type Props = Pick<Data, 'households' | 'invitations' | 'usualLimit'> & { reload: Reload };

export function Households({ households, invitations, usualLimit, reload }: Props) {
  const [link, setLink] = useState<Link>();
  return (
    <section id="households" className={PANEL}>
      <h2>Households</h2>
      <p className="text-sm text-muted-foreground">
        A limit holds for the weekly picks and the dossiers together. Of a job you see how it last ended and the day, and nothing of what it read.
      </p>
      <ul className="flex flex-col gap-4">
        {households.map((household) => (
          <One key={household.id} household={household} reload={reload} />
        ))}
        {invitations.map((invitation) => (
          <Open
            key={invitation.id}
            invitation={invitation}
            reload={reload}
            // Its link opens nothing any more
            gone={() => link?.name === invitation.name && setLink(undefined)}
          />
        ))}
      </ul>
      <Invite usualLimit={usualLimit} reload={reload} link={link} setLink={setLink} />
    </section>
  );
}
