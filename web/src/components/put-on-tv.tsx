import type { openedSchema } from '@schema/tv';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { postJson } from '@/lib/api';
import { appLink, webLink } from '@/lib/stremio-links';
import { openedWords } from '@/lib/tv-words';
import { readPicked, setPicked, usePicked } from '@/lib/use-picked';
import { type Tv, useTvs } from '@/lib/use-tvs';
import { cn } from '@/lib/utils';

/**
 * Puts a title in the household's own row, or takes it out (SPEC §8.3). It says which row holds it, and when the TV
 * shows the change.
 */
export function PutOnTv({ id, className, narrow }: { id: string; className?: string; /** One of three in a row. */ narrow?: boolean }) {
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
      <span className="font-semibold">{!there ? 'Put on the TV' : narrow ? 'Take it off' : 'Take off the TV row'}</span>
      <span role="status" className={cn('text-xs font-normal', error ? 'text-destructive' : 'text-muted-foreground', !error && (narrow ? 'line-clamp-2 break-words' : 'line-clamp-1 break-all'))}>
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
        <Button type="button" variant="outline" className="h-auto min-h-12 flex-1 gap-2 py-1 font-semibold whitespace-normal">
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

const watchButton = 'h-auto min-h-12 flex-1 gap-2 px-2 py-1 font-semibold whitespace-normal';

/** Opens the title in Stremio on a paired TV. Where there are several, it asks which. */
function OpenOnTv({ id, tvs, say }: { id: string; tvs: Tv[]; say: (said?: { text: string; bad?: boolean }) => void }) {
  const [busy, setBusy] = useState(false);
  const open = async (tv: Tv) => {
    setBusy(true);
    say(undefined);
    const sent = await postJson<z.infer<typeof openedSchema>>('/api/tv/open', { tv: tv.id, title: id });
    say(sent.ok ? openedWords(sent.data, tv.name) : { text: sent.error, bad: true });
    // The title may be in the row now
    if (sent.ok && sent.data.row) await readPicked();
    setBusy(false);
  };
  const label = busy ? 'Opening…' : 'Open on the TV';
  if (tvs.length === 1) {
    return (
      <Button type="button" variant="outline" className={watchButton} disabled={busy} onClick={() => void open(tvs[0]!)}>
        {label}
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className={watchButton} disabled={busy}>
          {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {tvs.map((tv) => (
          <DropdownMenuItem key={tv.id} className="min-h-11 px-3 text-base" onSelect={() => void open(tv)}>
            {tv.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The part “Watch” of a title's page: one row of buttons, and over it what the TV did. */
export function WatchTitle({ id, type }: { id: string; type: 'movie' | 'series' }) {
  const tvs = useTvs();
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  return (
    <section aria-label="Watch" className="relative col-span-full flex gap-2">
      {/* Over the picture, so that the answers stay in place */}
      {said && (
        <div className="absolute inset-x-0 bottom-full z-10 mb-2 shadow-lg">
          <Notice
            bad={said.bad}
            action={
              <Button type="button" variant="quiet" onClick={() => setSaid(undefined)}>
                Close
              </Button>
            }
          >
            {said.text}
          </Notice>
        </div>
      )}
      {tvs.length > 0 && <OpenOnTv id={id} tvs={tvs} say={setSaid} />}
      <PutOnTv id={id} narrow={tvs.length > 0} className={cn('flex-1', tvs.length > 0 && 'px-1')} />
      <OpenInStremio id={id} type={type} />
    </section>
  );
}
