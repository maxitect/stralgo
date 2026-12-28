import { useState } from 'react';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { setPicked, usePicked } from '@/lib/use-picked';
import { DeckSheet } from '../deck/answers-sheet';

/** The list of the household's own row: who added each title, and a way to take it off (SPEC §8.3). */
export function PickedList({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const picked = usePicked();
  const [error, setError] = useState<string>();
  const takeOff = async (id: string) => setError(await setPicked(id, false));
  return (
    <DeckSheet
      trigger={
        <Button variant="quiet" className="-my-3 min-h-11">
          List<span className="sr-only">: {name}</span>
        </Button>
      }
      open={open}
      onOpenChange={setOpen}
      quiet
      title={name}
      description="What the household put on the TV. A title leaves once it is watched."
    >
      {error && <p role="alert">{error}</p>}
      {picked && !picked.items.length && <p className="text-muted-foreground">Nothing is there now.</p>}
      <ul>
        {picked?.items.map(({ titleId, name: title, type, year, poster, addedBy }) => (
          <li key={titleId} className="flex items-center gap-3 border-b py-3">
            <Poster src={poster} name="" className="h-18 w-12 shrink-0 object-cover" />
            <span className="min-w-0 flex-1">
              <b className="block font-semibold break-words">{title}</b>
              <span className="block text-sm text-muted-foreground">
                {[type === 'series' ? 'Series' : 'Film', year, addedBy && `added by ${addedBy}`].filter(Boolean).join(' · ')}
              </span>
            </span>
            <Button variant="outline" className="min-h-11 shrink-0" onClick={() => void takeOff(titleId)}>
              Take off<span className="sr-only">: {title}</span>
            </Button>
          </li>
        ))}
      </ul>
    </DeckSheet>
  );
}
