import { Search } from 'lucide-react';

/** The way to the search, beside the bell. */
export const SearchButton = ({ here }: { here: boolean }) => (
  <a
    href="/search"
    aria-current={here ? 'page' : undefined}
    aria-label="Search"
    // The margins keep the header as high as it was
    className="-my-1 -mr-2 grid size-11 shrink-0 place-items-center rounded-full aria-[current=page]:bg-secondary"
  >
    <Search aria-hidden="true" className="size-6" />
  </a>
);
