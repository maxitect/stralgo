/** The pages with no tab of their own, reached from More. */
export const UNDER_MORE = ['/more', '/accounts', '/people', '/label', '/stats', '/status', '/ai', '/settings', '/dossier', '/dismiss', '/about', '/notifications', '/in-common', '/arrange', '/start'];

const TABS = ['home', 'rate', 'watch', 'tastes', 'more'] as const;
export type Tab = (typeof TABS)[number];

/** The tab an entry of the history carries, if it carries one: that of the page a title was opened from. */
const carried = (state: unknown) => TABS.find((tab) => tab === (state as { tab?: unknown } | null)?.tab);

/** The tab to mark on a page (SPEC §8.3). A title's page that no tab led to marks Watch. */
export function tabOf(path: string, state?: unknown): Tab | undefined {
  if (path === '/') return 'home';
  if (path === '/watch') return 'watch';
  if (path.startsWith('/title/')) return carried(state) ?? 'watch';
  if (path.startsWith('/rate')) return 'rate';
  if (path.startsWith('/tastes') || path.startsWith('/category/')) return 'tastes';
  if (UNDER_MORE.includes(path) || path.startsWith('/verdicts')) return 'more';
}

/** What a title opened from a page takes with it. From a notification, as from a link, it takes nothing. */
export const tabToCarry = (path: string, state: unknown) => (path === '/notifications' ? undefined : tabOf(path, state));
