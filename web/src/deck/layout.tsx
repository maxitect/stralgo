import { type ReactNode, type Ref, useContext } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { MainTag } from '@/lib/main-tag';
import { cn } from '@/lib/utils';
import { Status } from './status';
import type { Outbox } from './outbox';

type DeckProps = {
  children: ReactNode;
  /** Up to six posters, or a photo, not one poster. */
  several?: boolean;
  /**
   * In a wide window, `--about` is the room kept for the name and what is said of it, so the answers stay put. On a
   * phone, `--picture` is the least height of the picture.
   */
  className?: string;
};

/**
 * The frame of a page that asks about one card at a time: the tabs, the card, the answers under the thumb. In a wide
 * window the posters stand beside one column holding the lists, the name and the answers, as tall as the window up to a
 * limit and in the middle of it. With no card, the column stands alone.
 */
export function DeckMain({ children, several, className }: DeckProps) {
  const Main = useContext(MainTag);
  return (
    <Main
      data-deck
      data-several={several || undefined}
      className={cn(
        'group/deck mx-auto flex min-h-0 w-full max-w-[30rem] flex-1 flex-col gap-2.5 px-4 pb-1 select-none',
        '[--panel:23rem] [--stage:min(52rem,max(100dvh,40rem)-11rem)] min-[1200px]:[--panel:26rem] min-[900px]:my-auto min-[900px]:grid min-[900px]:max-h-[52rem] min-[900px]:max-w-6xl min-[900px]:grid-rows-[auto_minmax(auto,1fr)_auto_minmax(var(--about,5.75rem),auto)_auto_minmax(0,1fr)] min-[900px]:justify-center min-[900px]:gap-x-8 min-[900px]:gap-y-3 min-[900px]:px-8 min-[900px]:pb-2 min-[1200px]:gap-x-12',
        several
          ? 'min-[900px]:grid-cols-[minmax(0,1fr)_var(--panel)]'
          : 'min-[900px]:grid-cols-[minmax(0,calc(var(--stage)*2/3))_var(--panel)]',
        'min-[900px]:has-data-empty:grid-cols-[minmax(0,26rem)] min-[900px]:has-data-empty:[--about:auto]',
        className,
      )}
    >
      {children}
    </Main>
  );
}

type ListsProps = {
  label: string;
  lists: Record<string, string>;
  current: string;
  choose: (name: string) => void;
  /** Stands beside the tabs, taking no height from the card. */
  children?: ReactNode;
};

export const Lists = ({ label, lists, current, choose, children }: ListsProps) => (
  <div className="flex items-stretch gap-1.5 min-[900px]:relative min-[900px]:z-10 min-[900px]:col-start-2 min-[900px]:row-start-3 min-[900px]:has-[~[data-empty]]:col-start-1">
    <ToggleGroup
      type="single"
      aria-label={label}
      value={current}
      onValueChange={(name) => name && choose(name)}
      spacing={1}
      className="grid min-w-0 flex-1 auto-cols-fr grid-flow-col rounded-lg bg-secondary p-1"
    >
      {Object.entries(lists).map(([name, text]) => (
        <ToggleGroupItem
          key={name}
          value={name}
          className={cn(
            'h-auto min-h-11 w-full min-w-0 rounded-md px-0.5 font-semibold leading-tight whitespace-normal hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-foreground',
            Object.keys(lists).length > 2 && 'max-[359px]:text-[0.7rem]',
          )}
        >
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
    {children}
  </div>
);

type CardProps = {
  posters: ReactNode;
  title: ReactNode;
  about: ReactNode;
  heading: Ref<HTMLHeadingElement>;
  outbox: Outbox;
  /** Nothing to ask about, so no room is kept for posters. */
  empty: boolean;
};

export const Card = ({ posters, title, about, heading, outbox, empty }: CardProps) => (
  <section
    aria-live="polite"
    data-empty={empty || undefined}
    // In a wide window the card lends its parts to the frame's rows, and lets the pointer through to what lies on it
    className="relative flex min-h-0 flex-1 flex-col gap-2 text-center min-[900px]:pointer-events-none min-[900px]:col-span-full min-[900px]:row-span-full min-[900px]:row-start-1 min-[900px]:grid min-[900px]:grid-cols-subgrid min-[900px]:grid-rows-subgrid min-[900px]:gap-[inherit]"
  >
    <div
      className={cn(
        'absolute inset-x-0 top-0 z-10 text-left min-[900px]:pointer-events-auto min-[900px]:static min-[900px]:col-span-full min-[900px]:row-start-1',
        // Where nothing fills the height, the line sits on the group and not at the top of the window
        'min-[900px]:group-data-several/deck:row-start-2 min-[900px]:group-data-several/deck:self-end',
        empty && 'min-[900px]:row-start-2 min-[900px]:self-end',
      )}
    >
      <Status outbox={outbox} />
    </div>
    <div
      className={cn(
        'relative min-h-(--picture,5rem) flex-1 min-[900px]:@container-size min-[900px]:col-start-1 min-[900px]:row-span-5 min-[900px]:row-start-2',
        empty && 'min-[900px]:hidden',
      )}
    >
      {posters}
    </div>
    <div
      className={cn(
        'min-[900px]:pointer-events-auto min-[900px]:col-start-2 min-[900px]:row-start-4 min-[900px]:min-h-0 min-[900px]:self-end min-[900px]:text-left',
        empty && 'min-[900px]:col-start-1 min-[900px]:self-center min-[900px]:text-center',
      )}
    >
      <h1 ref={heading} tabIndex={-1} className="line-clamp-2 text-[1.45rem]">
        {title}
      </h1>
      <p className="text-sm text-muted-foreground">{about}</p>
    </div>
  </section>
);

export const Dock = ({ children }: { children: ReactNode }) => (
  <section className="flex flex-col gap-1.5 min-[900px]:relative min-[900px]:z-10 min-[900px]:col-start-2 min-[900px]:row-start-5 min-[900px]:gap-3 min-[900px]:[[data-empty]~&]:col-start-1">
    {children}
  </section>
);

/**
 * The quiet actions under the answers, at either end. On a phone the middle stays free, for the round tab that
 * rises into it (SPEC §8.3), and a label that does not fit beside it takes two lines.
 */
export const Foot = ({ start, end }: { start: ReactNode; end?: ReactNode }) => (
  <div className="grid grid-cols-2 gap-x-[4.5rem] min-[900px]:flex min-[900px]:justify-between min-[900px]:gap-x-2 [&_a]:min-w-11 [&_a]:shrink [&_a]:whitespace-normal [&_a]:px-0 [&_a]:text-center [&_a]:leading-tight [&_button]:min-w-11 [&_button]:shrink [&_button]:whitespace-normal [&_button]:px-0 [&_button]:leading-tight">
    <div className="flex min-w-0 justify-start gap-2 min-[900px]:contents">{start}</div>
    <div className="flex min-w-0 justify-end gap-2 min-[900px]:contents">{end}</div>
  </div>
);
