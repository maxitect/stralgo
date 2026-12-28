import type { householdSchema, summarySchema } from '@schema/session';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { StatusAlert } from '@/components/status-alert';
import { RowLink } from '@/components/row-link';
import type { Session, Viewer } from '@/components/session';
import { Page } from '@/components/shell';
import { useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';
import { Waiting } from '../deck/waiting';
import { SetupLink } from './setup-link';
import { WhoQuestions } from '../who/questions';

type Props = { session: Session; viewer: Viewer | undefined };

function ViewerTasks({ viewer }: { viewer: Viewer }) {
  const { data, failed, reload } = useLoad<z.infer<typeof summarySchema>>(`/api/summary/${viewer.slug}`);
  if (!data) return <Loading failed={failed} retry={reload} />;
  return (
    <ul className="flex flex-col gap-2.5">
      <RowLink
        href={`/rate/${viewer.slug}`}
        title="Rate titles"
        about={`${data.rated} rated. Your answers shape your next rows.`}
      />
      <RowLink
        href={`/tastes/${viewer.slug}`}
        title="Set your tastes"
        about={
          data.tastesToAnswer
            ? `Categories have changed, and some of your answers no longer count. ${data.tastesToAnswer} to answer again.`
            : `${data.tastes} answered. “Never” keeps a genre out of your rows.`
        }
      />
      {/* A dossier of somebody with an account is theirs alone, whoever answers for them */}
      {!viewer.account && (
        <RowLink
          href="/dossier"
          title="Read your dossier"
          about={data.dossier ? `Updated ${data.dossier}.` : 'No draft yet.'}
        />
      )}
    </ul>
  );
}

function HouseholdTasks({ session }: { session: Session }) {
  const { data, failed, reload } = useLoad<z.infer<typeof householdSchema>>('/api/household');
  if (!data) return <Loading failed={failed} retry={reload} />;
  return (
    <section className="flex flex-col gap-2.5">
      <h2>The household</h2>
      <ul className="flex flex-col gap-2.5">
        {session.labelled && (
          <RowLink
            href="/label"
            title="Say who watched what"
            about={`${data.queued} waiting. ${data.labelledByHand} labelled by hand.`}
          />
        )}
        <RowLink href="/accounts" title="Accounts" about="People, invites and whose pages you answer." />
      </ul>
      <p className="text-sm text-muted-foreground">{data.library} titles in the library.</p>
    </section>
  );
}

// What the lines above the question take of the height: its picture gives way to them, and on a low window what is known
// of the title gives way too where there are two, counting the one about the last question
const ALERTED =
  'has-[>:first-child>[role=alert]]:[--above:4.25rem] has-[>:first-child>[role=alert]]:[--least:4rem] max-[899px]:has-[>:first-child>[role=alert]]:gap-3 [@media(max-width:899px)_and_(max-height:760px)]:has-[>:first-child>[role=alert]]:[--facts-after:none]';
const FOR_THEM =
  '[--above:4.375rem] [--least:4rem] has-[>:first-child>[role=alert]]:[--above:8.625rem] max-[899px]:has-[>:first-child>[role=alert]]:gap-3 [@media(max-width:899px)_and_(max-height:760px)]:[--facts-after:none] [@media(max-width:899px)_and_(max-height:760px)]:has-[>:first-child>[role=alert]]:[--facts:none] [@media(max-width:899px)_and_(max-height:760px)]:has-[>:first-child>[role=alert]]:[--gap:0.5rem]';

export function HomePage({ session, viewer }: Props) {
  return (
    // Two columns in a wide window: what is asked, and what is left to do
    <Page
      className={cn(
        'min-[900px]:grid min-[900px]:max-w-6xl min-[900px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[900px]:items-start min-[900px]:gap-x-12',
        viewer && viewer.slug !== session.viewer ? FOR_THEM : ALERTED,
      )}
    >
      <div className="contents min-[900px]:col-span-full min-[900px]:flex min-[900px]:flex-col min-[900px]:gap-2.5 min-[900px]:empty:hidden">
        {session.isAdmin && <StatusAlert />}
        {viewer && <Waiting slug={viewer.slug} />}
      </div>
      <div className="contents min-[900px]:flex min-[900px]:min-w-0 min-[900px]:flex-col min-[900px]:gap-5">
        <WhoQuestions key={viewer?.slug ?? ''} slug={viewer?.slug} />
      </div>
      <div className="contents min-[900px]:flex min-[900px]:min-w-0 min-[900px]:flex-col min-[900px]:gap-5">
        <section className="flex flex-col gap-2.5">
          <h1 className="min-[1200px]:text-[2.5rem]">Left for you to do</h1>
          <SetupLink session={session} />
          {viewer ? (
            <ViewerTasks key={viewer.slug} viewer={viewer} />
          ) : (
            <p className="text-muted-foreground">You answer for no viewer yet.</p>
          )}
        </section>
        {session.isAdmin && <HouseholdTasks session={session} />}
      </div>
    </Page>
  );
}
