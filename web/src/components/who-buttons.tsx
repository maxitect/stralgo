import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { audienceChoices, hasCombinations, isCombination, sameAudience } from './who';

/** A box the size of a thumb, with its words. */
export const Check = ({ children, ...input }: { children: ReactNode } & React.ComponentProps<'input'>) => (
  <label className="flex min-h-11 items-center gap-2.5 font-semibold">
    <input type="checkbox" className="size-5.5 accent-(--primary)" {...input} />
    {children}
  </label>
);

type Props = {
  viewers: { slug: string; name: string }[];
  /** What the buttons are about, for a screen reader. */
  label: string;
  /** The audience there is now. */
  current?: string[];
  /** The audience the app supposes: first, and set apart, but not chosen. */
  guess?: string[];
  disabled?: boolean;
  /** How a button takes a tap, with the guard of the card it is on. */
  tap?: (act: () => void) => React.ComponentProps<'button'>;
  /** Offers _Nobody_ too, which chooses no viewer. */
  nobody?: boolean;
  choose: (slugs: string[]) => void;
};

/** One button for each viewer and one for all, and with three or more viewers ticks for the other combinations. */
export function WhoButtons({
  viewers,
  label: group,
  current,
  guess,
  disabled,
  tap = (act) => ({ onClick: act }),
  nobody,
  choose,
}: Props) {
  const combined = current && isCombination(viewers, current);
  const [ticked, setTicked] = useState<string[]>(combined ? current : []);
  const [open, setOpen] = useState(Boolean(combined));
  const isGuess = (slugs: string[]) => Boolean(guess && sameAudience(slugs, guess));
  // The guess comes first for the eye and so for the keyboard
  const offered = [...audienceChoices(viewers), ...(nobody ? [{ label: 'Nobody', slugs: [] }] : [])];
  const choices = offered.sort((a, b) => Number(isGuess(b.slugs)) - Number(isGuess(a.slugs)));
  return (
    <div role="group" aria-label={group} className="grid grid-cols-2 gap-2">
      {choices.map(({ label, slugs }) => (
        <Button
          key={label}
          variant="answer"
          disabled={disabled}
          aria-pressed={current ? sameAudience(current, slugs) : undefined}
          className={cn(
            'aria-pressed:border-2 aria-pressed:border-foreground aria-pressed:bg-secondary aria-pressed:text-foreground',
            isGuess(slugs) && 'relative col-span-2 mt-2 min-h-16 border-2 border-dashed border-primary text-lg',
          )}
          {...tap(() => choose(slugs))}
        >
          {isGuess(slugs) && (
            <span className="absolute -top-2.5 left-4 bg-background px-2 text-xs font-bold text-primary">Our guess</span>
          )}
          {label}
        </Button>
      ))}
      {hasCombinations(viewers) && (
        <div className="col-span-2">
          <Button variant="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
            More than one of you, not everyone
          </Button>
          {open && (
            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1" disabled={disabled}>
              <legend className="sr-only">{group}</legend>
              {viewers.map(({ slug, name }) => (
                <Check
                  key={slug}
                  checked={ticked.includes(slug)}
                  onChange={({ target }) =>
                    setTicked(target.checked ? [...ticked, slug] : ticked.filter((one) => one !== slug))
                  }
                >
                  {name}
                </Check>
              ))}
              <Button variant="answer" className="w-full" disabled={!ticked.length} {...tap(() => choose(ticked))}>
                Save
              </Button>
            </fieldset>
          )}
        </div>
      )}
    </div>
  );
}
