import type { ComponentProps, MouseEvent } from 'react';
import { withTab } from '@/lib/tabs';

/** A link to a category's page, which keeps the tab of this one marked (SPEC §8.3). */
export function CategoryLink({ href, ...props }: ComponentProps<'a'> & { href: string }) {
  const follow = (event: MouseEvent) => {
    // One opened in another window comes from no tab
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    location.assign(withTab(href));
  };
  return <a href={href} onClick={follow} {...props} />;
}
