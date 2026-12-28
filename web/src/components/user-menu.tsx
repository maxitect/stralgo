import { Check, LogOut } from 'lucide-react';
import { type ComponentProps, forwardRef, type ReactNode, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useWideWindow } from '@/lib/use-wide-window';
import { cn } from '@/lib/utils';
import { dossierHref, notYet, signOut, switchable, useLetAdmin } from './account';
import { type Session, switchTo, type Viewer } from './session';

const ITEM = 'flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-base';

// The name and the initial, as they stood in the header before they did anything
const Name = forwardRef<HTMLButtonElement, ComponentProps<'button'> & { session: Session; viewer: Viewer | undefined }>(
  ({ session, viewer, ...props }, ref) => {
    const name = viewer?.name ?? session.username;
    return (
      <button ref={ref} type="button" {...props} className="-my-1 flex min-h-11 min-w-11 items-center justify-end gap-2 rounded-full font-semibold">
        <span className="sr-only">Menu, </span>
        {/* Clear of the tabs, which stand between it and the brand in a wide window */}
        <span className="truncate min-[900px]:max-[1100px]:sr-only min-[1100px]:max-w-24 min-[1200px]:max-w-40">{name}</span>
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-viewer font-extrabold text-viewer-foreground">
          {name.slice(0, 1).toUpperCase()}
        </span>
      </button>
    );
  },
);

type Props = { session: Session; viewer: Viewer | undefined; path: string };

/** What the name at the top opens: a sheet on a phone, a small menu in a wide window (SPEC §8.3). */
export function UserMenu({ session, viewer, path }: Props) {
  const wide = useWideWindow();
  const letAdmin = useLetAdmin(session);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);
  const viewers = switchable(session);
  const missing = notYet(session.closed ?? []);
  const links = [
    { href: dossierHref(session), text: 'Your dossier' },
    ...(session.isAdmin
      ? [
          { href: '/settings', text: 'Settings' },
          { href: '/accounts', text: 'Accounts' },
        ]
      : []),
  ];
  const leave = async () => setError(await signOut('sign-out'));
  const go = (slug: string) => {
    setOpen(false);
    if (slug !== viewer?.slug) location.assign(switchTo(session, slug, path));
  };
  const failed = error ?? letAdmin?.error;
  const said = failed && (
    <p role="alert" className="px-3 py-1 text-sm text-destructive">
      {failed}
    </p>
  );
  const signedIn = `Signed in as ${session.username}`;

  if (wide) {
    const item = 'min-h-11 gap-2 px-3 text-base';
    return (
      // Not modal: it is a small menu, and hiding the page behind it would hide what can still be focused
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Name session={session} viewer={viewer} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel className="px-3 text-muted-foreground">{signedIn}</DropdownMenuLabel>
          {(viewers.length > 0 || missing) && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="px-3">Answer for</DropdownMenuLabel>
              {viewers.map(({ slug, name }) => (
                <DropdownMenuCheckboxItem
                  key={slug}
                  checked={slug === viewer?.slug}
                  onSelect={() => go(slug)}
                  className={cn(item, 'pl-8')}
                >
                  {name}
                </DropdownMenuCheckboxItem>
              ))}
              {missing && <p className="px-3 py-1.5 text-sm text-muted-foreground">{missing}</p>}
            </>
          )}
          <DropdownMenuSeparator />
          {links.map(({ href, text }) => (
            <DropdownMenuItem key={href} asChild className={item}>
              <a href={href}>{text}</a>
            </DropdownMenuItem>
          ))}
          {letAdmin && (
            <DropdownMenuCheckboxItem
              checked={letAdmin.on}
              // It stays open, so that the tick is seen
              onSelect={(event) => {
                event.preventDefault();
                void letAdmin.set(!letAdmin.on);
              }}
              className={cn(item, 'pl-8')}
            >
              Let the admin answer for me
            </DropdownMenuCheckboxItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              void leave();
            }}
            className={item}
          >
            Sign out
          </DropdownMenuItem>
          {said}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const section = (children: ReactNode) => <ul className="border-t py-1.5 first:border-t-0">{children}</ul>;
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Name session={session} viewer={viewer} />
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[90dvh] gap-0 overflow-y-auto rounded-t-xl px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]"
      >
        <SheetHeader className="px-3 pr-14">
          <SheetTitle>Menu</SheetTitle>
          <SheetDescription>{signedIn}</SheetDescription>
        </SheetHeader>
        {(viewers.length > 0 || missing) && (
          <div className="border-t pt-2">
            <h3 id="answer-for" className="px-3 text-sm font-semibold text-muted-foreground">
              Answer for
            </h3>
            {viewers.length > 0 && (
              <ul aria-labelledby="answer-for" className="py-1">
                {viewers.map(({ slug, name }) => (
                  <li key={slug}>
                    <button type="button" aria-current={slug === viewer?.slug || undefined} onClick={() => go(slug)} className={cn(ITEM, 'aria-[current]:font-bold')}>
                      <Check aria-hidden="true" className={cn('size-5', slug !== viewer?.slug && 'invisible')} />
                      {name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {missing && <p className="px-3 pt-1 pb-2.5 text-sm text-muted-foreground">{missing}</p>}
          </div>
        )}
        {section(
          <>
            {links.map(({ href, text }) => (
              <li key={href}>
                {/* An address of the page that is open loads nothing, so the menu has to go */}
                <a href={href} onClick={() => setOpen(false)} className={ITEM}>
                  {text}
                </a>
              </li>
            ))}
            {letAdmin && (
              <li>
                <button type="button" role="switch" aria-checked={letAdmin.on} onClick={() => void letAdmin.set(!letAdmin.on)} className={cn(ITEM, 'justify-between')}>
                  Let the admin answer for me
                  <span className="font-semibold">{letAdmin.on ? 'On' : 'Off'}</span>
                </button>
              </li>
            )}
          </>,
        )}
        {section(
          <li>
            <button type="button" onClick={() => void leave()} className={ITEM}>
              <LogOut aria-hidden="true" className="size-5" />
              Sign out
            </button>
          </li>,
        )}
        {said}
      </SheetContent>
    </Sheet>
  );
}
