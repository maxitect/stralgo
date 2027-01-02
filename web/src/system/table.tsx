import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { SURFACE } from './frame';

// In a narrow window a row is a block that names its cells. The roles say that it is a table still: a browser takes them away from
// one that is not drawn as one

export const Table = ({ heads, children, className }: { heads: ReactNode[]; children: ReactNode; className?: string }) => (
  <table role="table" className={cn('block w-full text-left text-[0.95rem] min-[1100px]:table', className)}>
    <thead role="rowgroup" className="sr-only text-sm text-muted-foreground min-[1100px]:not-sr-only min-[1100px]:table-header-group">
      <tr role="row">
        {heads.map((head, at) => (
          <th key={at} role="columnheader" scope="col" className="px-4 py-2 font-semibold">
            {head}
          </th>
        ))}
      </tr>
    </thead>
    {children}
  </table>
);

export const Body = (props: ComponentProps<'tbody'>) => <tbody role="rowgroup" className="block min-[1100px]:table-row-group" {...props} />;

export const Row = ({ className, ...props }: ComponentProps<'tr'>) => (
  <tr role="row" className={cn('flex flex-col gap-1.5 border-t px-4 py-3.5 min-[1100px]:table-row min-[1100px]:p-0', className)} {...props} />
);

const CELL = 'min-[1100px]:table-cell min-[1100px]:px-4 min-[1100px]:py-3 min-[1100px]:align-top';

export const Name = ({ className, ...props }: ComponentProps<'th'>) => (
  <th role="rowheader" scope="row" className={cn('block font-normal break-words', CELL, className)} {...props} />
);

/** `label` stands beside it in a narrow window, where the head of its column is not seen. */
export const Cell = ({ label, children, className, ...props }: ComponentProps<'td'> & { label?: string }) => (
  <td role="cell" className={cn(label ? 'grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3' : 'block', CELL, className)} {...props}>
    {label && (
      <span aria-hidden="true" className="text-sm text-muted-foreground min-[1100px]:hidden">
        {label}
      </span>
    )}
    {label ? <div className="min-w-0">{children}</div> : children}
  </td>
);

export const Surface = ({ children }: { children: ReactNode }) => <div className={cn(SURFACE, 'overflow-hidden')}>{children}</div>;
