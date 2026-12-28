import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { useShown } from '../deck/use-shown';
import type { Option, Person } from './options';

type Props = {
  options: Option[];
  guess?: Option & { because: string };
  combine: Person[];
  /** In every combination that is ticked. */
  known?: readonly string[];
  three: boolean;
  busy: boolean;
  tap: ReturnType<typeof useShown>['tap'];
  /** With no viewer, the answer is nobody. */
  choose: (viewers: string[]) => void;
  /** The quiet action beside _Nobody watched it_. */
  children?: React.ReactNode;
};

/** One button for each answer, and ticks for any other combination. No answer looks chosen before a tap. */
export function AnswerButtons({ options, guess, combine, known = [], three, busy, tap, choose, children }: Props) {
  const [ticked, setTicked] = useState<string[]>([]);
  return (
    <div className={three ? 'grid grid-cols-3 gap-2.5 pt-2.5' : 'grid grid-cols-2 gap-2.5 pt-2.5'}>
      {guess && (
        <Button
          variant="answer"
          disabled={busy}
          className="relative col-span-full min-h-16 border-2 border-dashed border-primary text-lg dark:border-primary"
          {...tap(() => choose(guess.viewers))}
        >
          <span className="absolute -top-2.5 left-4 bg-background px-2 text-xs font-bold text-primary">Our guess</span>
          {guess.label}
          <span className="text-xs font-normal text-muted-foreground">{guess.because}</span>
        </Button>
      )}
      {options.map((option) => (
        <Button key={option.viewers.join()} variant="answer" disabled={busy} {...tap(() => choose(option.viewers))}>
          {option.label}
        </Button>
      ))}
      {combine.length > 0 && (
        <details className="col-span-full">
          <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-3">
            More than one of you, not everyone
          </summary>
          <fieldset className="flex flex-col gap-1 rounded-lg border bg-card p-3">
            <legend className="sr-only">Who watched?</legend>
            {combine.map(({ slug, name }) => (
              <label key={slug} className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5 accent-primary"
                  checked={ticked.includes(slug)}
                  onChange={(event) =>
                    setTicked((last) => (event.target.checked ? [...last, slug] : last.filter((one) => one !== slug)))
                  }
                />
                {name}
              </label>
            ))}
            <Button disabled={busy || !ticked.length} {...tap(() => choose([...known, ...ticked]))}>
              Save
            </Button>
          </fieldset>
        </details>
      )}
      {/* In the row of the quiet actions, so that it adds no height on a low phone */}
      <div className="col-span-full flex flex-wrap justify-between">
        {children}
        <Button variant="quiet" disabled={busy} {...tap(() => choose([]))}>
          Nobody watched it
        </Button>
      </div>
    </div>
  );
}
