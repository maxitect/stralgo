import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type Props = { children: ReactNode; action?: ReactNode; bad?: boolean };

/** A line at the top of a page, or under a form, that says what happened. */
export const Notice = ({ children, action, bad }: Props) => (
  <div
    role={bad ? 'alert' : 'status'}
    className={cn(
      'flex items-center justify-between gap-3 rounded-lg border bg-secondary px-3.5 py-2',
      bad && 'border-2 border-destructive',
    )}
  >
    <span className="min-w-0 break-words">{children}</span>
    {action}
  </div>
);
