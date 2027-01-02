import { ChevronLeft, Ellipsis, Heart, House, Play, Star } from 'lucide-react';
import { type CSSProperties, type ReactNode, useContext } from 'react';
import { MainTag } from '@/lib/main-tag';
import { tabOf, UNDER_MORE } from '@/lib/tabs';
import { useWideWindow } from '@/lib/use-wide-window';
import { cn } from '@/lib/utils';
import { Bell } from './bell';
import { Notice } from './notice';
import { SearchButton } from './search-button';
import { backToYours, type Session, type Viewer } from './session';
import { Unsent } from '../deck/unsent';
import { UserMenu } from './user-menu';

const brand = () => document.title;

const Top = ({ children, back }: { children?: ReactNode; back?: boolean }) => (
  <header className="flex items-center justify-between gap-4 px-4 py-3 min-[900px]:mx-auto min-[900px]:h-20 min-[900px]:w-full min-[900px]:max-w-6xl min-[900px]:shrink-0 min-[900px]:px-8">
    {back ? (
      // The installed app has no back button (SPEC §8.3). The margin keeps the header as high as it was
      <a href="/more" className="-my-1 -ml-1 inline-flex min-h-11 items-center gap-0.5 pr-3 font-semibold">
        <ChevronLeft aria-hidden="true" className="size-5" />
        More
      </a>
    ) : (
      <span className="text-lg font-extrabold">{brand()}</span>
    )}
    {children}
  </header>
);

/** The top of the system admin's pages, which no household's links to (SPEC §8.3). */
export const SystemTop = ({ children }: { children?: ReactNode }) => (
  <header className="flex items-center justify-between gap-4 px-4 py-3 min-[900px]:mx-auto min-[900px]:h-20 min-[900px]:w-full min-[900px]:max-w-6xl min-[900px]:shrink-0 min-[900px]:px-8">
    <span className="text-lg font-extrabold">System</span>
    {children}
  </header>
);

/** A page seen without a session. */
export const Bare = ({ children, top = <Top /> }: { children: ReactNode; top?: ReactNode }) => (
  <>
    {top}
    <main className="mx-auto flex w-full max-w-[30rem] flex-col gap-5 px-4 pb-4 min-[900px]:my-auto">{children}</main>
  </>
);

type Props = { session: Session; viewer: Viewer | undefined; path: string; children: ReactNode };

/** The header, the line saying whose pages these are, and the tabs. */
export function Shell({ session, viewer, path, children }: Props) {
  // The tabs are above the page in a wide window and below it on a phone, and the keyboard meets them there too
  const above = useWideWindow();
  const current = tabOf(path, history.state);
  const tabs = [
    { tab: 'home', name: 'Home', href: '/', Icon: House },
    { tab: 'rate', name: 'Rate', href: viewer ? `/rate/${viewer.slug}` : '/rate', Icon: Star },
    { tab: 'watch', name: 'Watch', href: '/watch', Icon: Play },
    { tab: 'tastes', name: 'Tastes', href: viewer ? `/tastes/${viewer.slug}` : '/tastes', Icon: Heart },
    { tab: 'more', name: 'More', href: '/more', Icon: Ellipsis },
  ] as const;
  const colour = `var(--viewer-${(((viewer?.colour ?? 1) - 1) % 4) + 1})`;
  const nav = (
    <nav
      data-tabs
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-card pr-[env(safe-area-inset-right,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] min-[900px]:absolute min-[900px]:top-[calc(1rem+env(safe-area-inset-top,0px))] min-[900px]:bottom-auto min-[900px]:left-1/2 min-[900px]:w-md min-[900px]:-translate-x-1/2 min-[900px]:overflow-hidden min-[900px]:rounded-lg min-[900px]:border min-[900px]:p-0"
    >
      {tabs.map(({ tab, name, href, Icon }) => {
        const here = tab === current;
        // On a phone Watch is a round button that stands out of the bar, in the viewer's colour (SPEC §8.3)
        if (tab === 'watch' && !above) {
          return (
            <div key={tab} className="relative flex h-16 justify-center">
              <a
                href={href}
                aria-label={name}
                aria-current={here ? 'page' : undefined}
                className="absolute -top-6 grid size-18 place-items-center rounded-full border-3 border-background bg-viewer text-viewer-foreground"
              >
                <Icon aria-hidden="true" className="size-8 translate-x-0.5 fill-current" />
              </a>
              {/* The circle is always in colour, so the open tab has a mark of its own under it */}
              {here && <span aria-hidden="true" className="absolute bottom-1.5 h-1 w-8 rounded-full bg-viewer" />}
            </div>
          );
        }
        return (
          <a
            key={tab}
            href={href}
            aria-current={here ? 'page' : undefined}
            className={cn(
              'flex h-16 min-w-0 flex-col items-center justify-center gap-0.5 text-[0.8rem] whitespace-nowrap text-muted-foreground min-[900px]:h-12 min-[900px]:flex-row min-[900px]:gap-1.5 min-[900px]:text-[0.95rem]',
              here && 'font-bold text-foreground shadow-[inset_0_3px_0_var(--viewer)]',
            )}
          >
            <Icon aria-hidden="true" className="size-6" />
            {name}
          </a>
        );
      })}
    </nav>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{ '--viewer': colour } as CSSProperties}>
      <Top back={path !== '/more' && (/^\/(?:verdicts|outside)/.test(path) || UNDER_MORE.includes(path))}>
        <span className="flex min-w-0 items-center gap-2 font-semibold">
          <UserMenu session={session} viewer={viewer} path={path} />
          <SearchButton here={path === '/search'} />
          <Bell here={path === '/notifications'} />
        </span>
      </Top>
      {above && nav}
      {viewer && viewer.slug !== session.viewer && (
        <div className="mx-auto w-full max-w-[30rem] px-4 pb-2">
          <Notice
            action={
              <a
                href="/accounts"
                onClick={backToYours}
                className="inline-flex min-h-11 shrink-0 items-center underline underline-offset-3"
              >
                Back to yours
              </a>
            }
          >
            You are answering for {viewer.name}.
          </Notice>
        </div>
      )}
      <Unsent path={path} viewer={viewer?.slug} />
      {children}
      {!above && nav}
    </div>
  );
}

type PageProps = {
  children: ReactNode;
  /** In a wide window: room for two columns. Without it the column stays as narrow as on a phone. */
  wide?: boolean;
  className?: string;
};

/** A plain page: one column, two panels wide on a desktop where it asks for them. */
export function Page({ children, wide, className }: PageProps) {
  const Main = useContext(MainTag);
  return (
    <Main
      className={cn(
        'mx-auto flex w-full max-w-[30rem] flex-col gap-5 px-4 pb-4 min-[900px]:px-8 min-[900px]:pt-2 min-[900px]:pb-8',
        wide && 'min-[900px]:max-w-4xl',
        className,
      )}
    >
      {children}
    </Main>
  );
}
