import { CircleCheck, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { type PageProps, SURFACE } from './frame';
import { usd } from './figures';

const COUNTS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

const age = (days: number) => (days === 0 ? 'less than a day' : days === 1 ? '1 day' : `${days} days`);

function State({ needs, backups }: Pick<PageProps['data'], 'needs' | 'backups'>) {
  const Icon = needs.length ? TriangleAlert : CircleCheck;
  return (
    <div className="flex items-start gap-3.5">
      <Icon aria-hidden="true" strokeWidth={1.75} className={cn('size-10 shrink-0', needs.length > 0 && 'text-destructive')} />
      <div className="flex flex-col gap-1.5">
        <h1 className="text-[clamp(1.75rem,1.3rem+1.6vw,2.4rem)]">
          {needs.length ? `${COUNTS[needs.length] ?? needs.length} ${needs.length === 1 ? 'thing needs' : 'things need'} you` : 'All is well'}
        </h1>
        <p className="max-w-[44rem] text-pretty text-muted-foreground">
          {needs.length
            ? needs.length > 1 && 'The most pressing is first.'
            : `No job failed, no household is at its limit, every key in use is set, and the last backup is ${age(backups.days ?? 0)} old.`}
        </p>
      </div>
    </div>
  );
}

type Figure = { name: string; value: string; about: string; href: string };

export function Overview({ data }: PageProps) {
  const { needs, households, invitations, backups, month, next } = data;
  const figures: Figure[] = [
    {
      name: 'Households',
      value: String(households.length),
      about: invitations.length ? `${invitations.length} more invited` : 'None invited',
      href: '/system/households',
    },
    { name: `Spent in ${month}`, value: usd(households.reduce((sum, { spent }) => sum + spent, 0)), about: 'By all households', href: '/system/households' },
    {
      name: 'Last backup',
      value: backups.days === null ? 'None yet' : `${age(backups.days)} ago`,
      about: backups.last ? backups.last.when : backups.days === null ? 'One is made each week' : 'It is not seen from here',
      href: '/system/backups',
    },
    { name: 'Next job', value: next?.name ?? 'None', about: next?.when ?? 'No job has a time', href: '/system/jobs' },
  ];
  return (
    <>
      <State needs={needs} backups={backups} />
      {needs.length > 0 && (
        <ul className={SURFACE}>
          {needs.map(({ said, means, page, part, link }) => (
            <li key={`${page} ${part}`} className="flex flex-col items-start gap-x-6 gap-y-2 border-t p-4 first:border-t-0 min-[900px]:flex-row min-[900px]:items-center min-[900px]:justify-between">
              <div className="min-w-0">
                <h2 className="break-words">{said}</h2>
                <p className="max-w-[44rem] text-[0.95rem] text-pretty break-words">{means}</p>
              </div>
              <Button asChild variant="answer" className="min-h-11 shrink-0 px-5">
                <a href={`/system/${page}#${part}`} aria-label={`${link}: ${said}`}>
                  {link}
                </a>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <section aria-labelledby="figures" className="flex flex-col gap-3">
        <h2 id="figures">As it stands</h2>
        <ul className={cn(SURFACE, 'grid grid-cols-2 gap-px overflow-hidden bg-border min-[1100px]:grid-cols-4')}>
          {figures.map(({ name, value, about, href }) => (
            <li key={name} className="bg-card">
              <a href={href} className="group flex h-full flex-col px-4 py-3.5 -outline-offset-3">
                <span className="text-sm text-muted-foreground">{name}</span>
                <span className="text-xl leading-tight font-bold break-words underline-offset-3 group-hover:underline">{value}</span>
                <span className="text-sm text-muted-foreground">{about}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
