import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { appLink, webLink } from '@/lib/stremio-links';
import { setPicked, usePicked } from '@/lib/use-picked';
import { cn } from '@/lib/utils';

/**
 * Puts a title in the household's own row, or takes it out (SPEC §8.3). It says which row holds it, and when the TV
 * shows the change.
 */
export function PutOnTv({ id, className }: { id: string; className?: string }) {
  const picked = usePicked();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const there = !!picked?.items.some(({ titleId }) => titleId === id);
  const press = async () => {
    setBusy(true);
    setError(await setPicked(id, !there));
    setBusy(false);
  };
  const about = () => {
    if (error) return error;
    if (picked && !picked.on) return 'The row is switched off';
    return there ? `It is in “${picked?.name}”` : 'Shows when home reloads';
  };
  return (
    <Button
      type="button"
      variant="outline"
      disabled={!picked || busy}
      className={cn('h-auto min-h-12 flex-col gap-0 px-2 py-1.5 whitespace-normal', className)}
      onClick={() => void press()}
    >
      <span className="font-semibold">{there ? 'Take off the TV row' : 'Put on the TV'}</span>
      <span role="status" className={cn('text-xs font-normal', error ? 'text-destructive' : 'line-clamp-1 break-all text-muted-foreground')}>
        {about()}
      </span>
    </Button>
  );
}

/** Opens the title's page in Stremio on the device in hand. A browser does not say whether an app took the link. */
function OpenInStremio({ id, type }: { id: string; type: 'movie' | 'series' }) {
  const item = 'min-h-11 px-3 text-base';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-auto min-h-12 flex-1 gap-2 font-semibold whitespace-normal">
          Open in Stremio
          <ExternalLink aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild className={item}>
          <a href={appLink(type, id)}>In the Stremio app</a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={item}>
          <a href={webLink(type, id)} target="_blank" rel="noreferrer">
            On web.stremio.com
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The part “Watch” of a title's page: one row of buttons, which has room for more. */
export const WatchTitle = ({ id, type }: { id: string; type: 'movie' | 'series' }) => (
  <section aria-label="Watch" className="col-span-full flex gap-2">
    <PutOnTv id={id} className="flex-1" />
    <OpenInStremio id={id} type={type} />
  </section>
);
