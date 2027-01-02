import type { nextSchema } from '@schema/accounts';
import type { settingsPageSchema } from '@schema/settings';
import type { exportAskSchema, leaveSchema, viewerChangeSchema } from '@schema/welcome';
import { useState } from 'react';
import type { z } from 'zod';
import { backToYours } from '@/components/session';
import { Notice } from '@/components/notice';
import { Field, Form } from '@/components/fields';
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
import { save } from '@/lib/download';
import { MAX_PASSWORD } from '../../../src/auth/limits';
import { whoIsSignedIn } from '../deck/me';
import { forgetWaiting } from '../deck/outbox';

// What the admin of an invited household has on Settings, and nobody else (SPEC §8.3)

const panel = 'flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4';
type Settings = z.infer<typeof settingsPageSchema>;

/** Who watches: adding somebody, and taking somebody out. */
export function People({ viewers, full, reload }: Pick<Settings, 'viewers'> & { full: boolean; reload: () => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  const change = async (to: z.infer<typeof viewerChangeSchema>) => {
    const sent = await postJson('/api/viewers', to);
    if (sent.ok) await reload();
    return sent.ok ? undefined : sent.error;
  };
  return (
    <section aria-labelledby="people" className={panel}>
      <h2 id="people">Who watches</h2>
      <p className="text-sm text-muted-foreground">
        Everybody who watches on your Stremio account. A change reaches the rows when they are next made, and their names in
        Stremio after the addon is installed again there.
      </p>
      <ul className="flex flex-col">
        {viewers.map(({ slug, name }) => (
          <li key={slug} className="flex items-center justify-between gap-3 border-t py-1.5 first:border-t-0">
            <span className="min-w-0 break-words">{name}</span>
            {viewers.length > 1 && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="quiet" className="shrink-0" aria-label={`Take ${name} out`}>
                    Take out
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Take {name} out?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Their rows end. Their answers stay stored and count no more: add the same name again to have them back. An
                      account they have stays until you remove it on Accounts.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep</AlertDialogCancel>
                    <AlertDialogAction onClick={() => void change({ change: 'remove', slug }).then(setError)}>Take out</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </li>
        ))}
      </ul>
      {error && <Notice bad>{error}</Notice>}
      {!full && (
        <Form key={viewers.length} send={({ name }) => change({ change: 'add', name: name!.trim() })}>
          <Field label="Add a person" name="name" required maxLength={60} autoComplete="off" />
          <Button type="submit" variant="answer" className="min-[900px]:self-start min-[900px]:px-8">
            Add
          </Button>
        </Form>
      )}
    </section>
  );
}

const PasswordField = () => <Field label="Your password, again" name="password" type="password" autoComplete="current-password" required maxLength={MAX_PASSWORD} />;

/** This device takes no notification any more, whatever a push service still holds. */
async function endPush() {
  const registration = await navigator.serviceWorker?.getRegistration();
  await (await registration?.pushManager?.getSubscription())?.unsubscribe();
}

/** A copy of everything, and the end of the household. */
export function Leave({ name }: { name: string }) {
  const [asking, setAsking] = useState(false);
  const leave = async (fields: Record<string, string>) => {
    const sent = await postJson<z.infer<typeof nextSchema>>('/api/leave', { name: fields.name!, password: fields.password! } satisfies z.infer<typeof leaveSchema>);
    if (!sent.ok) return sent.error;
    backToYours();
    forgetWaiting(() => localStorage, whoIsSignedIn()?.household);
    // The server forgot the device already
    await endPush().catch(() => {});
    location.assign(sent.data.next);
    return undefined;
  };
  return (
    <section aria-labelledby="leave" className={panel}>
      <h2 id="leave">Leave</h2>
      <p>
        <a href="/welcome" className="inline-flex min-h-11 items-center underline underline-offset-3">
          What is kept here, and who can read it
        </a>
      </p>
      <h3 className="font-semibold">Take a copy</h3>
      <p className="text-sm text-muted-foreground">
        One ZIP file with everything that is kept of your household, each person’s answers and dossier included. No key and no
        password is in it. Keep it somewhere safe.
      </p>
      <Form send={({ password }) => save('/api/leave/export', { password: password! } satisfies z.infer<typeof exportAskSchema>, 'stralgo.zip')}>
        <PasswordField />
        <Button type="submit" variant="answer" className="min-[900px]:self-start min-[900px]:px-8">
          Download the copy
        </Button>
      </Form>
      <h3 className="border-t pt-3 font-semibold">Delete everything</h3>
      <p className="text-sm text-muted-foreground">
        At once and for good: what was watched and answered, the dossiers, the rows, everybody’s account, and the key to your
        Stremio account. Answers that still wait on a phone are lost. What was marked in Stremio stays there, and so does the
        addon, which then shows nothing: take it out in Stremio. The server’s weekly backups hold your household until the last
        of 8 is replaced, after about 8 weeks.
      </p>
      {asking ? (
        <Form send={leave}>
          <Field label={<>Type the name of your household: {name}</>} name="name" required autoCapitalize="none" autoComplete="off" />
          <PasswordField />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" className="px-6">
              Delete everything
            </Button>
            <Button type="button" variant="quiet" onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        </Form>
      ) : (
        <Button variant="answer" className="self-start px-6" onClick={() => setAsking(true)}>
          Delete this household
        </Button>
      )}
    </section>
  );
}
