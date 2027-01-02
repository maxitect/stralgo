import type { invitationSchema, inviteSchema, limitSchema, removeHouseholdSchema, takeBackSchema } from '@schema/system';
import { useState } from 'react';
import type { z } from 'zod';
import { Field, Form } from '@/components/fields';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import { MAX_PASSWORD } from '../../../src/auth/limits';
import { fullness, usd } from './figures';
import { type Data, Head, type PageProps, type Reload, Says, SURFACE } from './frame';
import { Body, Cell, Name, Row, Surface, Table } from './table';

type Household = Data['households'][number];
type Invitation = Data['invitations'][number];

const OUTCOMES = { succeeded: 'Worked', failed: 'Failed', running: 'Running', left_out: 'Left out, over the limit' };

function Limit({ household: { id, limit }, reload }: { household: Household; reload: Reload }) {
  const [saved, setSaved] = useState(false);
  const save = async ({ usd: given }: Record<string, string>) => {
    setSaved(false);
    const sent = await postJson('/api/system/limit', { household: id, monthUsd: Number(given) } satisfies z.infer<typeof limitSchema>);
    if (!sent.ok) return sent.error;
    await reload();
    setSaved(true);
    return undefined;
  };
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">Its limit</h3>
      <p className="text-sm">
        The most that its weekly picks and dossiers may cost in a month. It holds at once: a run that could go over it does not start.
      </p>
      <Form send={save}>
        <Field
          id={`limit-${id}`}
          label="Dollars a month, 0 for nothing paid"
          name="usd"
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          required
          defaultValue={limit ?? ''}
          className="max-w-60"
        />
        <Button type="submit" className="min-h-11 self-start px-5">
          Save the limit
        </Button>
      </Form>
      {saved && <Notice>Saved. The limit is {usd(limit ?? 0)} a month.</Notice>}
    </div>
  );
}

/** The end of a household, as its own admin has it on _Settings_. */
function Remove({ household: { id, name }, reload }: { household: Household; reload: Reload }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="outline" className="min-h-11 self-start border-destructive px-5 text-base text-destructive" onClick={() => setOpen(true)}>
        Remove {name}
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

function Invited({ invitation: { id, name, country, limit, until }, reload, gone }: { invitation: Invitation; reload: Reload; gone: () => void }) {
  const [error, setError] = useState<string>();
  const takeBack = async () => {
    const sent = await postJson('/api/system/invite/back', { id } satisfies z.infer<typeof takeBackSchema>);
    setError(sent.ok ? undefined : sent.error);
    if (!sent.ok) return;
    gone();
    await reload();
  };
  return (
    <Row className="first:max-[899px]:border-t-0">
      <Name className="font-semibold">{name}</Name>
      <Cell label="Country">{country}</Cell>
      <Cell label="Limit">{usd(limit)} a month</Cell>
      <Cell label="Works until">{until}</Cell>
      <Cell>
        <Button variant="quiet" className="-my-2.5 -ml-2" aria-label={`Take back the invitation of ${name}`} onClick={() => void takeBack()}>
          Take it back
        </Button>
        {error && <Notice bad>{error}</Notice>}
      </Cell>
    </Row>
  );
}

type Link = z.infer<typeof invitationSchema>;

type InviteProps = { usualLimit: number; reload: Reload; link: Link | undefined; setLink: (link: Link) => void; open: boolean; close: () => void };

function Invite({ usualLimit, reload, link, setLink, open, close }: InviteProps) {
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
    close();
    await reload();
    return undefined;
  };
  if (!link && !open) return null;
  return (
    <section aria-label="Invite a household" className={cn(SURFACE, 'flex max-w-[44rem] flex-col gap-3 p-4')}>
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
      {open && (
        <Form send={invite}>
          <p className="text-sm">
            For people you know: you pay for what their AI features cost, and could read what is kept of them in the server’s files. They
            are told so before they connect anything.
          </p>
          <Field label="What you call the household" autoFocus name="name" required maxLength={60} autoComplete="off" />
          <Field label="Country, two letters such as GB" name="country" required minLength={2} maxLength={2} autoCapitalize="characters" autoComplete="off" />
          <Field label="Dollars a month, 0 for nothing paid" name="usd" type="number" inputMode="decimal" min="0" step="any" required defaultValue={usualLimit} />
          <div className="flex gap-2">
            <Button type="submit" className="px-6">
              Make a link
            </Button>
            <Button type="button" variant="quiet" onClick={close}>
              Cancel
            </Button>
          </div>
        </Form>
      )}
    </section>
  );
}

function Spent({ household: { spent, limit, atLimit, leftOut } }: { household: Household }) {
  const full = fullness(spent, limit);
  return (
    <div className="flex max-w-64 flex-col gap-1">
      <span>
        <b>{usd(spent)}</b>
        {limit === null ? ', with no limit' : limit === 0 ? '. Its limit is $0, so nothing paid starts' : ` of ${usd(limit)}`}
      </span>
      {full !== null && (
        <span aria-hidden="true" className="block h-2 overflow-hidden rounded-full bg-secondary">
          <span className={cn('block h-full rounded-r-full bg-primary', atLimit && 'bg-destructive')} style={{ width: `${full}%` }} />
        </span>
      )}
      {atLimit && <Says bad>At its limit: nothing paid starts until next month</Says>}
      {!atLimit && leftOut.length > 0 && <Says bad>No room for: {leftOut.join(', ')}</Says>}
    </div>
  );
}

function JobsOf({ household: { jobs, setUp } }: { household: Household }) {
  const failed = jobs.filter((job) => job.failed);
  if (!failed.length && !setUp) return 'Not set up yet: they start once its admin connects Stremio';
  if (!jobs.length) return 'None has run yet';
  if (!failed.length) return <Says>{jobs.every(({ outcome }) => outcome === 'succeeded') ? 'All worked' : 'None failed of late'}</Says>;
  return (
    <ul>
      {failed.map(({ name, day }) => (
        <li key={name}>
          <Says bad>
            {name} failed, {day}
          </Says>
        </li>
      ))}
    </ul>
  );
}

/** What is asked for less often than the figures, under the row of its household. */
function More({ household, reload }: { household: Household; reload: Reload }) {
  const { jobs, limit, removable } = household;
  return (
    <div className="grid gap-x-8 gap-y-6 min-[1100px]:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="font-semibold">How each of its jobs last ended</h3>
        {jobs.length ? (
          <ul>
            {jobs.map((job) => (
              <li key={job.name} className="flex justify-between gap-4 border-t py-2 first:border-t-0">
                <span>{job.name}</span>
                <span className={cn('shrink-0 text-right max-[899px]:shrink', job.failed && 'font-bold text-destructive')}>
                  {OUTCOMES[job.outcome]}, {job.day}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">None yet.</p>
        )}
        <p className="text-sm text-muted-foreground">Its admin has them on “Is it working?”. You see how each ended and the day, and nothing of what it read.</p>
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        {limit !== null && <Limit household={household} reload={reload} />}
        {removable && (
          <div className="flex flex-col gap-2 border-t pt-4">
            <h3 className="font-semibold">Remove it</h3>
            <p className="text-sm">It deletes everything of theirs for good. You are asked for its name and your password first.</p>
            <Remove household={household} reload={reload} />
          </div>
        )}
        {limit === null && !removable && <p className="text-sm">It is the first household, which the server was set up for. It has no limit and cannot be removed.</p>}
      </div>
    </div>
  );
}

function One({ household, reload, named }: { household: Household; reload: Reload; named: boolean }) {
  const [open, setOpen] = useState(named);
  const { id, name, rows } = household;
  return (
    <>
      <Row id={`household-${id}`} className="first:max-[899px]:border-t-0">
        <Name className="font-semibold">{name}</Name>
        <Cell label="Spent" className="min-[900px]:min-w-52">
          <Spent household={household} />
        </Cell>
        <Cell label="Its jobs">
          <JobsOf household={household} />
        </Cell>
        <Cell label="Latest rows" className="min-[1100px]:whitespace-nowrap">{rows ?? 'None yet'}</Cell>
        <Cell>
          <Button
            variant="quiet"
            className="-my-2.5 -ml-2"
            aria-expanded={open}
            aria-controls={`more-${id}`}
            aria-label={`${open ? 'Close' : 'Open'} ${name}`}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Close' : 'Open'}
          </Button>
        </Cell>
      </Row>
      {open && (
        <Row id={`more-${id}`} className="border-t-0 bg-background">
          <Cell colSpan={5}>
            <More household={household} reload={reload} />
          </Cell>
        </Row>
      )}
    </>
  );
}

/** What each cost in the months before, as the table of this month has it. */
function Earlier({ households, earlier }: Pick<Data, 'households' | 'earlier'>) {
  const of = (month: Data['earlier'][number], id: number) => month.spent.find((one) => one.id === id)?.usd ?? 0;
  return (
    <section aria-labelledby="earlier" className="flex flex-col gap-3">
      <h2 id="earlier">Earlier months</h2>
      <Surface>
        <Table heads={['Household', ...earlier.map(({ month }) => month)]}>
          <Body>
            {households.map(({ id, name }) => (
              <Row key={id} className="first:max-[899px]:border-t-0">
                <Name className="font-semibold">{name}</Name>
                {earlier.map((month) => (
                  <Cell key={month.month} label={month.month} className="tabular-nums">
                    {usd(of(month, id))}
                  </Cell>
                ))}
              </Row>
            ))}
            {households.length > 1 && (
              <Row>
                <Name className="font-semibold">All</Name>
                {earlier.map((month) => (
                  <Cell key={month.month} label={month.month} className="font-semibold tabular-nums">
                    {usd(households.reduce((sum, { id }) => sum + of(month, id), 0))}
                  </Cell>
                ))}
              </Row>
            )}
          </Body>
        </Table>
      </Surface>
    </section>
  );
}

export function Households({ data: { households, invitations, usualLimit, month, earlier }, reload }: PageProps) {
  const [link, setLink] = useState<Link>();
  const [inviting, setInviting] = useState(false);
  const named = Number(/^#(?:household|limit)-(\d+)$/.exec(location.hash)?.[1]);
  return (
    <>
      <Head
        title="Households"
        action={
          <Button className="min-h-11 px-5" aria-expanded={inviting} onClick={() => setInviting(true)}>
            Invite a household
          </Button>
        }
      >
        Who uses this server, and what each costs you. You see how a household’s jobs end and the day, and no title, name or answer of theirs.
      </Head>
      <Invite usualLimit={usualLimit} reload={reload} link={link} setLink={setLink} open={inviting} close={() => setInviting(false)} />
      <Surface>
        <Table heads={['Household', `Spent in ${month}`, 'Its jobs', 'Latest rows', <span className="sr-only">Actions</span>]}>
          <Body>
            {households.map((household) => (
              <One key={household.id} household={household} reload={reload} named={household.id === named} />
            ))}
          </Body>
        </Table>
      </Surface>
      <section aria-labelledby="invited" className="flex flex-col gap-3">
        <h2 id="invited">Invited</h2>
        {invitations.length ? (
          <Surface>
            <Table heads={['Household', 'Country', 'Limit', 'The link works until', <span className="sr-only">Actions</span>]}>
              <Body>
                {invitations.map((invitation) => (
                  <Invited
                    key={invitation.id}
                    invitation={invitation}
                    reload={reload}
                    // Its link opens nothing any more
                    gone={() => link?.name === invitation.name && setLink(undefined)}
                  />
                ))}
              </Body>
            </Table>
          </Surface>
        ) : (
          <p className="max-w-[44rem]">
            Nobody is waiting. An invitation is a link that you send: whoever opens it first is the admin of a household of their own here, and
            you pay for its AI features up to the limit that you set.
          </p>
        )}
      </section>
      {earlier.length > 0 && <Earlier households={households} earlier={earlier} />}
    </>
  );
}
