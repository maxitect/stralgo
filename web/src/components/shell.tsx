import { ChevronLeft, Ellipsis, Heart, House, Star } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useWideWindow } from '@/lib/use-wide-window';
import { cn } from '@/lib/utils';
import { Bell } from './bell';
import { Notice } from './notice';
import { backToYours, type Session, type Viewer } from './session';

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

/** A page seen without a session. */
export const Bare = ({ children }: { children: ReactNode }) => (
  <>
    <Top />
    <main className="mx-auto flex w-full max-w-[30rem] flex-col gap-5 px-4 pb-4 min-[900px]:my-auto">{children}</main>
  </>
);

// The pages with no tab of their own are reached from More
const UNDER_MORE = ['/more', '/accounts', '/people', '/label', '/rows', '/stats', '/status', '/ai', '/settings', '/dossier', '/dismiss', '/about', '/notifications'];

type Props = { session: Session; viewer: Viewer | undefined; path: string; children: ReactNode };

/** The header, the line saying whose pages these are, and the tabs. */
export function Shell({ session, viewer, path, children }: Props) {
  // The tabs are above the page in a wide window and below it on a phone, and the keyboard meets them there too
  const above = useWideWindow();
  const tabs = [
    { name: 'Home', href: '/', Icon: House, here: path === '/' || path === '/start' },
    { name: 'Rate', href: viewer ? `/rate/${viewer.slug}` : '/rate', Icon: Star, here: path.startsWith('/rate') },
    { name: 'Tastes', href: viewer ? `/tastes/${viewer.slug}` : '/tastes', Icon: Heart, here: path.startsWith('/tastes') },
    { name: 'More', href: '/more', Icon: Ellipsis, here: UNDER_MORE.includes(path) || path.startsWith('/verdicts') },
  ];
  const colour = `var(--viewer-${(((viewer?.colour ?? 1) - 1) % 4) + 1})`;
  const nav = (
    <nav
      data-tabs
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t bg-card pr-[env(safe-area-inset-right,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] min-[900px]:absolute min-[900px]:top-[calc(1rem+env(safe-area-inset-top,0px))] min-[900px]:bottom-auto min-[900px]:left-1/2 min-[900px]:w-md min-[900px]:-translate-x-1/2 min-[900px]:overflow-hidden min-[900px]:rounded-lg min-[900px]:border min-[900px]:p-0"
    >
      {tabs.map(({ name, href, Icon, here }) => (
        <a
          key={name}
          href={href}
          aria-current={here ? 'page' : undefined}
          className={cn(
            'flex h-16 flex-col items-center justify-center gap-0.5 text-[0.8rem] text-muted-foreground min-[900px]:h-12 min-[900px]:flex-row min-[900px]:gap-2 min-[900px]:text-[0.95rem]',
            here && 'font-bold text-foreground shadow-[inset_0_3px_0_var(--viewer)]',
          )}
        >
          <Icon aria-hidden="true" className="size-6" />
          {name}
        </a>
      ))}
    </nav>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{ '--viewer': colour } as CSSProperties}>
      <Top back={path !== '/more' && (path === '/start' || path.startsWith('/verdicts') || UNDER_MORE.includes(path))}>
        <span className="flex min-w-0 items-center gap-2 font-semibold">
          {viewer && (
            <>
              {/* Clear of the tabs, which stand between it and the brand in a wide window */}
              <span className="truncate min-[900px]:max-w-26 min-[1200px]:max-w-56">{viewer.name}</span>
              <span
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-full bg-viewer font-extrabold text-viewer-foreground"
              >
                {viewer.name.slice(0, 1)}
              </span>
            </>
          )}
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
export const Page = ({ children, wide, className }: PageProps) => (
  <main
    className={cn(
      'mx-auto flex w-full max-w-[30rem] flex-col gap-5 px-4 pb-4 min-[900px]:px-8 min-[900px]:pt-2 min-[900px]:pb-8',
      wide && 'min-[900px]:max-w-4xl',
      className,
    )}
  >
    {children}
  </main>
);
