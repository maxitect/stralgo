import type { accountsSchema, inviteLinkSchema } from '@schema/accounts';
import { useState } from 'react';
import type { z } from 'zod';
import { Form, NewPasswordField, UserNameField } from '@/components/fields';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { notYet } from '@/components/account';
import { backToYours } from '@/components/session';
import { Page } from '@/components/shell';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';

type Accounts = z.infer<typeof accountsSchema>;
type Account = Accounts['accounts'][number];

const panel = 'flex flex-col gap-3 rounded-lg border bg-card p-4';
const select = 'min-h-12 w-full rounded-md border border-input bg-card px-3 font-normal';

const ViewerSelect = ({ viewers, value, none }: { viewers: Accounts['viewers']; value?: string; none?: string }) => (
  <label className="flex flex-col gap-1.5 font-semibold">
    Viewer
    <select name="viewer" defaultValue={value} className={select}>
      {none !== undefined && <option value="">{none}</option>}
      {viewers.map(({ slug, name }) => (
        <option key={slug} value={slug}>
          {name}
        </option>
      ))}
    </select>
  </label>
);

function Person({ account, name, changed }: { account: Account; name: string | undefined; changed: () => void }) {
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const remove = async () => {
    const sent = await postJson('/api/accounts/remove', { id: account.id });
    if (sent.ok) changed();
    else setError(sent.error);
  };
  const about = [name && `Viewer ${name}`, account.isAdmin && 'Admin', account.you && 'You'].filter(Boolean).join('. ');
  return (
    <li className="flex flex-col gap-1 border-b py-3 last:border-0">
      <b className="font-semibold">{account.username}</b>
      <span className="text-sm text-muted-foreground">{about}</span>
      {error && <Notice bad>{error}</Notice>}
      {account.letsAnswer && (
        <>
          <span className="text-sm">{account.username} lets you answer for {name}.</span>
          <a href={`/rate/${account.viewer}`} className="inline-flex min-h-11 items-center self-start underline underline-offset-3">
            Answer for {name}
          </a>
        </>
      )}
      {!account.you && name && !account.letsAnswer && <span className="text-sm">{notYet([name])}</span>}
      {!account.you && (
        <>
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold underline underline-offset-3">
              Set a new password
              <span className="sr-only"> for {account.username}</span>
            </summary>
            <Form
              send={async ({ password }) => {
                const sent = await postJson('/api/accounts/password', { id: account.id, password });
                setSaved(sent.ok);
                return sent.ok ? undefined : sent.error;
              }}
            >
              <NewPasswordField />
              <Button type="submit" variant="answer">
                Save the password
              </Button>
              {saved && <Notice>Saved. {account.username} is signed out everywhere.</Notice>}
            </Form>
          </details>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="quiet" className="self-start">
                Remove {account.username}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove {account.username}?</AlertDialogTitle>
                <AlertDialogDescription>
                  They can no longer sign in. Their answers and rows stay.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep</AlertDialogCancel>
                <AlertDialogAction onClick={() => void remove()}>Remove</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </li>
  );
}

function Invite({ free, changed }: { free: Accounts['viewers']; changed: () => void }) {
  const [link, setLink] = useState<z.infer<typeof inviteLinkSchema>>();
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Form
        send={async (fields) => {
          const sent = await postJson<z.infer<typeof inviteLinkSchema>>('/api/accounts/invite', fields);
          if (!sent.ok) return sent.error;
          setLink(sent.data);
          setCopied(false);
          changed();
          return undefined;
        }}
      >
        <ViewerSelect viewers={free} />
        <Button type="submit">Make an invite link</Button>
      </Form>
      {link && (
        <div role="status" className="flex flex-col gap-2 rounded-lg border bg-secondary p-3">
          <span>
            <b>Send this to {link.viewer}.</b> It works once, for 7 days, and is not shown again.
          </span>
          <input readOnly value={link.url} aria-label="Invite link" className={select} />
          {/* Only a page of HTTPS or localhost has a clipboard */}
          {navigator.clipboard && (
            <Button
              variant="answer"
              onClick={() => void navigator.clipboard.writeText(link.url).then(() => setCopied(true))}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

export function AccountsPage() {
  const { data, failed, reload } = useLoad<Accounts>('/api/accounts');
  if (!data) {
    return (
      <Page wide>
        <Loading failed={failed} retry={reload} />
      </Page>
    );
  }
  const changed = () => void reload();
  const nameOf = (slug: string | null) => data.viewers.find((viewer) => viewer.slug === slug)?.name;
  const me = data.accounts.find((account) => account.you);
  const free = data.viewers.filter((viewer) => !viewer.hasAccount);
  const invited = free.filter((viewer) => viewer.invited);
  return (
    <Page wide>
      <h1>Accounts</h1>
      <div className="grid items-start gap-5 min-[900px]:grid-cols-2">
        <section className={panel}>
          <h2>People</h2>
          <ul>
            {data.accounts.map((account) => (
              <Person key={account.id} account={account} name={nameOf(account.viewer)} changed={changed} />
            ))}
            {free.map(({ slug, name }) => (
              <li key={slug} className="flex items-center justify-between gap-3 border-b py-3 last:border-0">
                <span className="flex flex-col">
                  <b className="font-semibold">{name}</b>
                  <span className="text-sm text-muted-foreground">A viewer with no account</span>
                </span>
                <a href={`/rate/${slug}`} className="inline-flex min-h-11 items-center underline underline-offset-3">
                  Answer for {name}
                </a>
              </li>
            ))}
          </ul>
        </section>
        <div className="flex flex-col gap-5">
          <section className={panel}>
            <h2>Your own pages</h2>
            <p className="text-muted-foreground">
              You answer for {nameOf(me?.viewer ?? null) ?? 'no viewer'}. You can also answer for a viewer who has no
              account, or whose account lets you.
            </p>
            <Form
              key={me?.viewer ?? ''}
              send={async (fields) => {
                const sent = await postJson('/api/accounts/viewer', fields);
                if (!sent.ok) return sent.error;
                // The header and the tabs are of the old answer
                backToYours();
                location.reload();
                return undefined;
              }}
            >
              <ViewerSelect
                viewers={data.viewers.filter((viewer) => !viewer.hasAccount || viewer.slug === me?.viewer)}
                value={me?.viewer ?? ''}
                none="None of the viewers"
              />
              <Button type="submit" variant="answer">
                Save
              </Button>
            </Form>
          </section>
          <section className={panel}>
            <h2>Add a person</h2>
            {!free.length && <p>Every viewer has an account.</p>}
            {free.length > 0 && (
              <>
                <Invite free={free} changed={changed} />
                {invited.map(({ slug, name }) => (
                  <p key={slug} className="text-sm text-muted-foreground">
                    {name} has a link that is not used yet.
                  </p>
                ))}
                <details>
                  <summary className="flex min-h-11 cursor-pointer items-center font-semibold underline underline-offset-3">
                    Or create the account yourself
                  </summary>
                  <Form
                    send={async (fields) => {
                      const sent = await postJson('/api/accounts', fields);
                      if (!sent.ok) return sent.error;
                      changed();
                      return undefined;
                    }}
                  >
                    <ViewerSelect viewers={free} />
                    <UserNameField />
                    <NewPasswordField />
                    <Button type="submit" variant="answer">
                      Create account
                    </Button>
                  </Form>
                </details>
              </>
            )}
          </section>
        </div>
      </div>
    </Page>
  );
}
