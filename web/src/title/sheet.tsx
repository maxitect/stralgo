import { ChevronLeft } from 'lucide-react';
import { useContext } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { MainTag } from '@/lib/main-tag';
import { type TitleOverlay, useListed } from './overlay';
import { TitleViewer } from './viewer';

/** The whole window over the page it was opened from, with the way back. */
export function TitleSheet({ overlay, children }: { overlay: TitleOverlay; children: (id: string) => React.ReactNode }) {
  useListed(overlay.owner);
  const { answeringFor } = useContext(TitleViewer);
  return (
    <Sheet open={!!overlay.id} onOpenChange={(open) => !open && overlay.close()}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          overlay.restoreFocus();
        }}
        className="inset-0 h-dvh gap-0 overflow-y-auto border-0 pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] outline-hidden"
      >
        <SheetTitle className="sr-only">About a title</SheetTitle>
        <SheetDescription className="sr-only">What is known about it, and your answer.</SheetDescription>
        <div className="mx-auto flex w-full max-w-[30rem] items-center justify-between gap-4 shrink-0 px-4 min-[900px]:max-w-6xl min-[900px]:px-8">
          <Button variant="quiet" className="-ml-1 min-h-11 gap-0.5" onClick={overlay.close}>
            <ChevronLeft aria-hidden="true" className="size-5" />
            Back
          </Button>
          {/* It lies over the line of the page that says so */}
          {answeringFor && <span className="min-w-0 truncate text-sm">Answering for {answeringFor}</span>}
        </div>
        {/* Low windows scroll it, rather than lay one part over another */}
        {overlay.id && (
          <div className="flex min-h-[34rem] flex-1 flex-col">
            <MainTag.Provider value="div">{children(overlay.id)}</MainTag.Provider>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
