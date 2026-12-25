import { useState } from 'react';
import { cn } from '@/lib/utils';

/** A poster from the one other host, which is told nothing about where the request comes from. */
export function Poster({ src, name, className }: { src: string; name: string; className?: string }) {
  const [failed, setFailed] = useState<string>();
  if (failed === src) {
    return (
      <span className={cn('grid place-items-center rounded-md bg-secondary p-1 text-center text-xs', className)}>
        No poster
      </span>
    );
  }
  return (
    <img
      referrerPolicy="no-referrer"
      loading="lazy"
      src={src}
      alt={name}
      onError={() => setFailed(src)}
      className={cn('rounded-md object-contain', className)}
    />
  );
}
