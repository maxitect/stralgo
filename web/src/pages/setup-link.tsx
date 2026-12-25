import { RowLink } from '@/components/row-link';
import type { Session } from '@/components/session';
import { readSkipped, type Start, stepsLeft } from '@/lib/setup';
import { useLoad } from '@/lib/use-load';

const steps = (count: number) => `${count} ${count === 1 ? 'step' : 'steps'}`;

/** The way to the setup from the home page, until it is finished or put away. */
export function SetupLink({ session }: { session: Session }) {
  const { data } = useLoad<Start>('/api/start');
  if (!data || data.putAway) return null;
  const { mine, others } = stepsLeft(data, readSkipped(session.username));
  // With no rows yet it stays, to show what the first jobs are doing
  if (!mine && !others.length && data.titles) return null;
  const about = [
    mine ? `${steps(mine)} left for you. Each can wait.` : 'Nothing left for you.',
    ...others.map(({ name, left }) => `${name} has ${steps(left)} left.`),
    ...(data.titles ? [] : ['The first rows are not ready yet.']),
  ].join(' ');
  return (
    <ul>
      <RowLink href="/start" title="Finish setting up" about={about} />
    </ul>
  );
}
