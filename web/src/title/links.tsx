/** The name in a row of a list, which opens the title's card. */
export const TitleName = ({ name, open }: { name: string; open: () => void }) => (
  // As high as a finger needs, and no higher to the row
  <button type="button" onClick={open} className="-my-3 block max-w-full py-3 text-left font-semibold break-words underline-offset-4 hover:underline">
    {name}
  </button>
);

/** The picture beside it, which does the same. The name serves the keyboard and a screen reader. */
export const TitlePicture = ({ open, children }: { open: () => void; children: React.ReactNode }) => (
  <button type="button" tabIndex={-1} aria-hidden="true" onClick={open} className="shrink-0">
    {children}
  </button>
);
