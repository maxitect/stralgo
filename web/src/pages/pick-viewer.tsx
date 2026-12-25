import { RowLink } from '@/components/row-link';
import type { Session } from '@/components/session';
import { Page } from '@/components/shell';

/** `/rate` and `/tastes` when the caller has no viewer of their own and may answer for several, or for none. */
export function PickViewerPage({ session, base }: { session: Session; base: 'rate' | 'tastes' }) {
  return (
    <Page>
      <h1>{base === 'rate' ? 'Rate' : 'Tastes'}</h1>
      {!session.viewers.length && <p className="text-muted-foreground">Every viewer answers on their own account.</p>}
      <ul className="flex flex-col gap-2.5">
        {session.viewers.map(({ slug, name }) => (
          <RowLink key={slug} href={`/${base}/${slug}`} title={`Answer for ${name}`} about={`${name} has no account.`} />
        ))}
      </ul>
    </Page>
  );
}
