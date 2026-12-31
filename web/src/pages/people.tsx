import type { peopleSchema } from '@schema/people';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { RowLink } from '@/components/row-link';
import { Page } from '@/components/shell';
import { useLoad } from '@/lib/use-load';
import { ImdbName } from '../title/imdb-name';

export function PeoplePage() {
  const { data, failed, reload } = useLoad<z.infer<typeof peopleSchema>>('/api/people');
  return (
    <Page wide>
      <h1>People</h1>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        <>
          <section className="flex flex-col gap-2.5">
            <p className="text-muted-foreground">Say whom you love, or never want to see, on your tastes page.</p>
            <ul className="flex flex-col gap-2.5 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:gap-5">
              {data.viewers.map(({ slug, name }) => (
                <RowLink key={slug} href={`/tastes/${slug}`} title={`${name}’s tastes`} about="People, genres and concepts" />
              ))}
            </ul>
          </section>
          <div className="grid gap-5 min-[900px]:grid-cols-2">
            {data.learned.map(({ viewer, people }) => (
              <section key={viewer.slug}>
                <h2>{viewer.name}</h2>
                <p className="text-sm text-muted-foreground">
                  Learned from the history. These widen the catalogue. Love someone on the tastes page to lift their titles.
                </p>
                {!people.length && <p>No one yet: it takes two liked titles.</p>}
                <ul>
                  {people.map((person) => (
                    <li key={person.name + person.titles.join()} className="border-b py-3">
                      <b className="font-semibold">
                        {person.imdbId ? <ImdbName id={person.imdbId} name={person.name} inline /> : person.name}
                      </b>
                      {[person.roles, `${person.count} liked`].map((part) => part && ` · ${part}`)}
                      <span className="block text-sm text-muted-foreground">{person.titles.join(', ')}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </Page>
  );
}
