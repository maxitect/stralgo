import { useState } from 'react';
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
import { InstallSteps } from '@/components/install';
import { Button } from '@/components/ui/button';
import { RowLink } from '@/components/row-link';
import { Notice } from '@/components/notice';
import { dossierHref, notYet, signOut as leave, switchable, useLetAdmin } from '@/components/account';
import { type Session, switchTo, type Viewer } from '@/components/session';
import { Page } from '@/components/shell';

export function MorePage({ session, viewer }: { session: Session; viewer: Viewer | undefined }) {
  const [error, setError] = useState<string>();
  const signOut = async (path: 'sign-out' | 'sign-out-everywhere') => setError(await leave(path));
  const letAdmin = useLetAdmin(session);
  const viewers = switchable(session);
  const missing = notYet(session.closed ?? []);
  return (
    <Page wide>
      <h1>More</h1>
      <section className="flex flex-col gap-2.5">
        <h2>Yours</h2>
        <ul className="flex flex-col gap-2.5 min-[900px]:grid min-[900px]:grid-cols-2">
          <RowLink
            href={viewer ? `/verdicts/${viewer.slug}` : '/verdicts'}
            title="Would you watch these?"
            about="Judge today’s rows, one title at a time"
          />
          <RowLink href="/notifications" title="Notifications" about="What is new, and what waits for your answer" />
          <RowLink href="/start" title="Setup" about="What is left to do, and the state of the first jobs" />
          <RowLink href={dossierHref(session)} title="Your dossier" about="What the curator is told about you" />
          <RowLink
            href={viewer ? `/outside/${viewer.slug}` : '/outside'}
            title="Other services"
            about="Bring in what was watched and rated elsewhere"
          />
          <RowLink href="/dismiss" title="Not for me" about="Take a title out of your rows" />
          {session.sharer && !session.isAdmin && (
            <RowLink href="/settings" title="Settings" about="Whether the results of your tests are shared with whoever runs the server" />
          )}
          {session.labelled && <RowLink href="/in-common" title="In common" about="What two of you like, and where you differ" />}
        </ul>
      </section>
      {(viewers.length > 0 || missing) && (
        <section className="flex flex-col gap-2.5">
          <h2>Answer for</h2>
          <ul className="flex flex-wrap gap-2.5 empty:hidden">
            {viewers.map(({ slug, name }) => (
              <li key={slug}>
                <Button
                  variant="answer"
                  className="px-6"
                  aria-pressed={slug === viewer?.slug}
                  onClick={() => location.assign(switchTo(session, slug, '/more'))}
                >
                  {name}
                </Button>
              </li>
            ))}
          </ul>
          {missing && <p className="text-sm text-muted-foreground">{missing}</p>}
        </section>
      )}
      {letAdmin && (
        <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
          <Button variant="answer" role="switch" aria-checked={letAdmin.on} onClick={() => void letAdmin.set(!letAdmin.on)}>
            Let the admin answer for me: {letAdmin.on ? 'on' : 'off'}
          </Button>
          <p className="text-sm text-muted-foreground">
            The admin can then rate, set tastes and pick what to watch as you. Your notifications, password and devices stay yours, and
            what you answer yourself is never written over.
          </p>
          {letAdmin.error && <Notice bad>{letAdmin.error}</Notice>}
        </section>
      )}
      {session.isAdmin && (
        <section className="flex flex-col gap-2.5">
          <h2>The household</h2>
          <ul className="flex flex-col gap-2.5 min-[900px]:grid min-[900px]:grid-cols-2">
            {session.labelled && <RowLink href="/label" title="Who watched what" about="Correct or finish the labels" />}
            <RowLink href="/people" title="People" about="Who each viewer keeps coming back to" />
            <RowLink href="/arrange" title="Choose the rows" about="Which rows the TV has, in what order, and a row for each favourite" />
            <RowLink href="/stats" title="Stats" about="How often the rows are opened" />
            <RowLink href="/status" title="Is it working?" about="Jobs, the Stremio connection and backups" />
            <RowLink href="/ai" title="AI features" about="What a language model does, who runs it and what it costs" />
            {session.labelled && <RowLink href="/dossier#shared" title="Shared dossier" about="What you enjoy together" />}
            <RowLink href="/accounts" title="Accounts" about="People, invites and passwords" />
            <RowLink href="/settings" title="Settings" about="Names, language and region, times and spending limits" />
          </ul>
        </section>
      )}
      <InstallSteps />
      <ul className="flex flex-col gap-2.5 min-[900px]:grid min-[900px]:grid-cols-2">
        {session.household && <RowLink href="/welcome" title="What is kept" about="What this server holds of you, who can read it and how to leave" />}
        <RowLink href="/about" title="About" about="Where the films, series, ratings and pictures come from" />
      </ul>
      <section className="flex flex-col gap-2 rounded-lg border bg-card p-4 min-[900px]:flex-row min-[900px]:flex-wrap min-[900px]:items-center min-[900px]:gap-4">
        <p className="text-sm text-muted-foreground min-[900px]:mr-auto">Signed in as {session.username}.</p>
        {error && <Notice bad>{error}</Notice>}
        <Button variant="answer" className="min-[900px]:px-8" onClick={() => void signOut('sign-out')}>
          Sign out
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="quiet">Sign out on every device</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Sign out on every device?</AlertDialogTitle>
              <AlertDialogDescription>Every phone and computer signed in as you has to sign in again.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Stay signed in</AlertDialogCancel>
              <AlertDialogAction onClick={() => void signOut('sign-out-everywhere')}>Sign out everywhere</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
    </Page>
  );
}
