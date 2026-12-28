import { AnyTitle } from './any';
import { useTitleOverlay } from './overlay';
import { TitleSheet } from './sheet';

/** For a list outside a deck: `open(id)` shows the title's card, and `sheet` belongs somewhere on the page. */
export function useOpenTitle() {
  const overlay = useTitleOverlay();
  return {
    open: overlay.open,
    sheet: <TitleSheet overlay={overlay}>{(id) => <AnyTitle id={id} />}</TitleSheet>,
  };
}
