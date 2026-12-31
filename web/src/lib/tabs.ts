/** The pages with no tab of their own, reached from More. */
export const UNDER_MORE = ['/more', '/accounts', '/people', '/label', '/stats', '/status', '/ai', '/settings', '/dossier', '/dismiss', '/about', '/notifications', '/in-common', '/arrange', '/start', '/outside'];

const TABS = ['home', 'rate', 'watch', 'tastes', 'more'] as const;
export type Tab = (typeof TABS)[number];

/** The tab an entry of the history carries, if it carries one: that of the page a title was opened from. */
const carried = (state: unknown) => TABS.find((tab) => tab === (state as { tab?: unknown } | null)?.tab);

/** The tab to mark on a page (SPEC §8.3). Where no tab led to it, a title's page marks Watch, and a category's Tastes. */
export function tabOf(path: string, state?: unknown): Tab | undefined {
  if (path === '/') return 'home';
  // It is about the titles on Watch, which More links too
  if (path === '/watch' || path.startsWith('/verdicts')) return 'watch';
  if (path.startsWith('/title/')) return carried(state) ?? 'watch';
  if (path.startsWith('/category/')) return carried(state) ?? 'tastes';
  if (path.startsWith('/rate')) return 'rate';
  if (path.startsWith('/tastes')) return 'tastes';
  if (UNDER_MORE.includes(path) || path.startsWith('/outside')) return 'more';
}

/** What a title or a category opened from a page takes with it. From a notification, as from a link, it takes nothing. */
export const tabToCarry = (path: string, state: unknown) => (path === '/notifications' ? undefined : tabOf(path, state));

const FROM = '#from=';

/** An address to follow from here, with the tab for the page's entry of the history: a link itself carries none. */
export function withTab(href: string): string {
  const tab = tabToCarry(location.pathname, history.state);
  return tab ? `${href}${FROM}${tab}` : href;
}

/** Moves the tab that `withTab` put in the address into the entry, so that the address is the same from every tab. */
export function takeTab() {
  if (!location.hash.startsWith(FROM)) return;
  const tab = carried({ tab: location.hash.slice(FROM.length) });
  history.replaceState({ ...history.state, tab }, '', `${location.pathname}${location.search}`);
}
