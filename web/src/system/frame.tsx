import type { nextSchema } from '@schema/accounts';
import type { systemPageSchema } from '@schema/system';
import { Archive, ChartColumn, CircleCheck, Clock, Gauge, House, Menu, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';
import { REFRESH_MS } from '../pages/status';

export type Data = z.infer<typeof systemPageSchema>;
export type Reload = () => Promise<unknown>;
export type PageProps = { data: Data; reload: Reload };

/** One surface that holds a table or a part of a page. */
export const SURFACE = 'min-w-0 rounded-lg border bg-card';
export const LINK = 'underline underline-offset-3';

const NAV = [
  { page: undefined, name: 'Overview', Icon: Gauge },
  { page: 'households', name: 'Households', Icon: House },
  { page: 'results', name: 'What works', Icon: ChartColumn },
  { page: 'jobs', name: 'Jobs', Icon: Clock },
  { page: 'backups', name: 'Backups', Icon: Archive },
  { page: 'settings', name: 'Settings', Icon: SlidersHorizontal },
] as const;

/** How many things need somebody, by more than colour. */
const Mark = ({ count }: { count: number }) =>
  count > 0 && (
    <span className="inline-flex items-center gap-1 text-sm font-bold text-destructive tabular-nums">
      <TriangleAlert aria-hidden="true" className="size-4" />
      {count}
      <span className="sr-only">{count === 1 ? 'thing needs you' : 'things need you'}</span>
    </span>
  );

/** Well or not, by its shape and its words. */
export const Says = ({ bad, children }: { bad?: boolean; children: ReactNode }) => {
  const Icon = bad ? TriangleAlert : CircleCheck;
  return (
    <span className={cn('flex min-w-0 items-start gap-1.5', bad && 'font-bold text-destructive')}>
      <Icon aria-hidden="true" className="mt-[0.15em] size-[1.1em] shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
};

/** What the page is for, and its one action, if it has one. */
export const Head = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-col gap-1.5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1>{title}</h1>
      {action}
    </div>
    <p className="max-w-[44rem] text-pretty text-muted-foreground">{children}</p>
  </div>
);

function SignOut({ username }: { username: string }) {
  const [error, setError] = useState<string>();
  const leave = async () => {
    const sent = await postJson<z.infer<typeof nextSchema>>('/api/system/sign-out');
    if (sent.ok) location.assign(sent.data.next);
    else setError(`You may still be signed in. ${sent.error}`);
  };
  return (
    <div className="mt-2 border-t px-3 pt-2 min-[900px]:mt-auto">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm text-muted-foreground">{username}</span>
        <Button variant="quiet" className="-mr-2" onClick={() => void leave()}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

/** The side bar of a wide window. On a phone the same list, behind a button. */
function Side({ path, data }: { path: string; data: Data | undefined }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);
  const needs = data?.needs ?? [];
  return (
    <header className="border-b bg-card min-[900px]:sticky min-[900px]:top-0 min-[900px]:flex min-[900px]:h-dvh min-[900px]:flex-col min-[900px]:overflow-y-auto min-[900px]:border-r min-[900px]:border-b-0">
      <div className="flex min-h-14 items-center justify-between gap-4 px-4 py-1.5 min-[900px]:px-5 min-[900px]:pt-4">
        <span className="text-lg font-extrabold">System</span>
        <button
          ref={button}
          type="button"
          aria-expanded={open}
          aria-controls="system-menu"
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-input px-3.5 font-semibold min-[900px]:hidden"
          onClick={() => setOpen(!open)}
        >
          <Menu aria-hidden="true" className="size-5" />
          Menu
          <Mark count={needs.length} />
        </button>
      </div>
      <div id="system-menu" className={cn('flex-1 flex-col px-2 pb-3 min-[900px]:flex', open ? 'flex' : 'hidden')}>
        <nav aria-label="System">
          <ul>
            {NAV.map(({ page, name, Icon }) => {
              const href = page ? `/system/${page}` : '/system';
              const here = href === path;
              return (
                <li key={name}>
                  <a
                    href={href}
                    aria-current={here ? 'page' : undefined}
                    className={cn(
                      'flex min-h-11 items-center gap-3 rounded-md px-3 text-muted-foreground hover:text-foreground',
                      here && 'bg-secondary font-bold text-foreground',
                    )}
                  >
                    <Icon aria-hidden="true" className="size-5 shrink-0" />
                    <span className="flex-1">{name}</span>
                    <Mark count={needs.filter((need) => need.page === page).length} />
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
        {data && <SignOut username={data.username} />}
      </div>
    </header>
  );
}

/** Goes to the part that the address names, which was not there yet when the browser looked for it. */
function useLanding(ready: boolean) {
  useEffect(() => {
    if (!ready || !location.hash) return;
    const part = document.getElementById(location.hash.slice(1));
    if (!part) return;
    if (!(part instanceof HTMLInputElement)) part.tabIndex = -1;
    part.focus({ preventScroll: true });
    part.scrollIntoView({ block: 'center' });
  }, [ready]);
}

/** What every page of the system admin stands in. All read the same data, since each page marks what needs somebody on the others. */
export function Frame({ path, Page }: { path: string; Page: (props: PageProps) => ReactNode }) {
  const { data, failed, reload } = useLoad<Data>('/api/system');
  const busy = data?.jobs.some((job) => job.asked || job.last?.outcome === 'running');
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void reload(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [busy, reload]);
  useLanding(!!data);
  return (
    <div className="min-[900px]:-mb-12 min-[900px]:grid min-[900px]:min-h-dvh min-[900px]:grid-cols-[14.5rem_minmax(0,1fr)]">
      <Side path={path} data={data} />
      <main className="flex min-w-0 flex-col gap-6 px-4 pt-5 pb-10 min-[900px]:max-w-[80rem] min-[900px]:px-9 min-[900px]:pt-7">
        {data ? <Page data={data} reload={reload} /> : <Loading failed={failed} retry={reload} />}
      </main>
    </div>
  );
}
