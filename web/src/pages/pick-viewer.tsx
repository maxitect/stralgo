import { RowLink } from '@/components/row-link';
import type { Session } from '@/components/session';
import { Page } from '@/components/shell';

const TITLES = { rate: 'Rate', tastes: 'Tastes', verdicts: 'Would you watch these?', outside: 'Other services' };

/** `/rate`, `/tastes`, `/verdicts` and `/outside` when the caller has no viewer of their own and may answer for several, or for none. */
export function PickViewerPage({ session, base }: { session: Session; base: 'rate' | 'tastes' | 'verdicts' | 'outside' }) {
  return (
    <Page>
      <h1>{TITLES[base]}</h1>
      {!session.viewers.length && <p className="text-muted-foreground">Every viewer answers on their own account.</p>}
      <ul className="flex flex-col gap-2.5">
        {session.viewers.map(({ slug, name, account }) => (
          <RowLink
            key={slug}
            href={`/${base}/${slug}`}
            title={`Answer for ${name}`}
            about={account ? `${name} lets you answer for them.` : `${name} has no account.`}
          />
        ))}
      </ul>
    </Page>
  );
}
