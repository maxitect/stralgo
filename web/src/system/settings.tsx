import { cn } from '@/lib/utils';
import { FeatureCard } from '../pages/ai';
import { LIMITS, Section, Setting, within } from '../pages/settings';
import { Head, type PageProps, Says, SURFACE } from './frame';

/** In a wide window what a part is for stands on the left, and its fields on the right. */
const SPLIT = 'min-[1100px]:grid min-[1100px]:grid-cols-[17rem_minmax(0,1fr)] min-[1100px]:content-start min-[1100px]:gap-x-8 min-[1100px]:gap-y-2';
const SPLIT_FORM = cn(SPLIT, 'min-[1100px]:[&>form]:col-start-2 min-[1100px]:[&>form]:row-span-2 min-[1100px]:[&>form]:row-start-1 min-[1100px]:[&>form]:max-w-[26rem] min-[1100px]:grid-rows-[auto_1fr]');

const Keys = ({ keys }: Pick<PageProps['data'], 'keys'>) => (
  <section aria-labelledby="keys" className={cn(SURFACE, 'flex flex-col gap-3 p-4', SPLIT, 'min-[1100px]:grid-rows-[auto_1fr]')}>
    <h2 id="keys">Keys</h2>
    <p className="text-sm text-muted-foreground">
      What the server uses other services with. They are set in deploy/.env on the server, and read when it starts. No page shows one.
    </p>
    <ul className="min-[1100px]:col-start-2 min-[1100px]:row-span-2 min-[1100px]:row-start-1">
      {keys.map(({ name, use, set, missing }) => (
        <li key={name} id={`key-${name}`} className="flex items-start justify-between gap-4 border-t py-2 first:border-t-0 first:pt-0">
          <span className="flex min-w-0 flex-col">
            <span className="font-semibold break-all">{name}</span>
            <span className="text-sm text-muted-foreground">{use}</span>
          </span>
          <span className="shrink-0">{set ? <Says>Set</Says> : missing ? <Says bad>Missing</Says> : 'Not set'}</span>
        </li>
      ))}
    </ul>
  </section>
);

export function Settings({ data, reload }: PageProps) {
  const { language, limits, times } = data;
  const shared = { reload, api: '/api/system/settings', className: SPLIT_FORM };
  return (
    <>
      <Head title="Settings">What holds for every household here. Each household’s admin has the rest in the household’s own Settings.</Head>
      <div className="flex flex-col gap-4">
        <Keys keys={data.keys} />
        <Section
          {...shared}
          title="Language of the titles"
          about="Titles are stored once for every household, in this language: those looked up from now on come in it, and those stored keep theirs."
          held={language}
          body={(changed) => ({ group: 'language', language: changed.language!.trim() })}
        >
          {(errors) => <Setting id="language" label="Language" hint="Such as en-GB" defaultValue={language} errors={errors} autoCapitalize="none" autoComplete="off" />}
        </Section>
        <FeatureCard feature={data.categories} reload={reload} api="/api/system/categories" />
        <Section
          {...shared}
          title="Limits of the categories"
          about="What sorting titles into categories may cost, for all households together. Holds from the next run."
          held={limits}
          body={(changed) => ({ group: 'limits', limits: within('limits', changed, Number) })}
        >
          {(errors) =>
            LIMITS.map(({ key, label }) => (
              <Setting key={key} id={`limits.${key}`} label={label} type="number" inputMode="decimal" min="0" step="any" defaultValue={limits[key]} errors={errors} />
            ))
          }
        </Section>
        <Section
          {...shared}
          title="Times of the jobs"
          about="By the clock of the first household. The scheduler takes a new time within a minute. One that has passed today waits for its next turn."
          held={times}
          body={(changed) => ({ group: 'times', times: within('times', changed, (at) => at) })}
        >
          {(errors) =>
            times.map(({ job, name, weekly, at }) => (
              <Setting key={job} id={`times.${job}`} label={weekly ? `${name} (Sundays)` : name} type="time" defaultValue={at} errors={errors} />
            ))
          }
        </Section>
      </div>
    </>
  );
}
