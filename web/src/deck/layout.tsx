import type { ReactNode, Ref } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Status } from './status';
import type { Outbox } from './outbox';

/** The frame of a page that asks about one card at a time: the tabs, the card, the answers under the thumb. */
export const DeckMain = ({ children }: { children: ReactNode }) => (
  <main
    data-deck
    className="mx-auto flex min-h-0 w-full max-w-[30rem] flex-1 flex-col gap-2.5 px-4 pb-1 select-none min-[900px]:grid min-[900px]:max-w-5xl min-[900px]:grid-cols-[minmax(0,1fr)_26rem] min-[900px]:grid-rows-[auto_minmax(0,1fr)] min-[900px]:gap-x-12 min-[900px]:gap-y-6 min-[900px]:px-8 min-[900px]:py-6"
  >
    {children}
  </main>
);

type ListsProps = { label: string; lists: Record<string, string>; current: string; choose: (name: string) => void };

export const Lists = ({ label, lists, current, choose }: ListsProps) => (
  <ToggleGroup
    type="single"
    aria-label={label}
    value={current}
    onValueChange={(name) => name && choose(name)}
    spacing={1}
    className="grid w-full auto-cols-fr grid-flow-col rounded-lg bg-secondary p-1 min-[900px]:col-start-2 min-[900px]:self-start"
  >
    {Object.entries(lists).map(([name, text]) => (
      <ToggleGroupItem
        key={name}
        value={name}
        className="h-auto min-h-11 w-full rounded-md font-semibold leading-tight whitespace-normal hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-foreground"
      >
        {text}
      </ToggleGroupItem>
    ))}
  </ToggleGroup>
);

type CardProps = { posters: ReactNode; title: string; about: ReactNode; heading: Ref<HTMLHeadingElement>; outbox: Outbox };

export const Card = ({ posters, title, about, heading, outbox }: CardProps) => (
  <section
    aria-live="polite"
    className="relative flex min-h-0 flex-1 flex-col gap-2 text-center min-[900px]:col-start-1 min-[900px]:row-span-2 min-[900px]:row-start-1"
  >
    <div className="absolute inset-x-0 top-0 z-10 text-left">
      <Status outbox={outbox} />
    </div>
    <div className="relative min-h-24 flex-1">{posters}</div>
    <div>
      <h1 ref={heading} tabIndex={-1} className="line-clamp-2 text-[1.45rem]">
        {title}
      </h1>
      <p className="text-sm text-muted-foreground">{about}</p>
    </div>
  </section>
);

export const Dock = ({ children }: { children: ReactNode }) => (
  <section className="flex flex-col gap-1.5 min-[900px]:col-start-2 min-[900px]:justify-center min-[900px]:gap-3">
    {children}
  </section>
);
