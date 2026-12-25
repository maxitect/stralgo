import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Notice } from './notice';

/** What stands in for a page while it loads, or when it could not. */
export function Loading({ failed, retry }: { failed?: boolean; retry: () => void }) {
  if (failed) {
    return (
      <>
        <Notice bad>This page did not load. Your saved answers are safe.</Notice>
        <Button className="min-[900px]:self-start min-[900px]:px-8" onClick={retry}>
          Try again
        </Button>
      </>
    );
  }
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-8 w-3/5" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}
