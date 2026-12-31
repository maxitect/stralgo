/** The page Trakt sends the browser back to (`src/api/trakt.ts`). */
export const TRAKT_RETURN_PATH = '/trakt/return';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export type TraktWay = 'redirect' | 'code';

/**
 * The ways of signing in to offer here, the main one first. A redirect needs `https`, or this machine. On an iPhone the
 * installed app may come back in a window that is not signed in, so the code leads there.
 */
export function traktWays({ protocol, hostname }: Pick<Location, 'protocol' | 'hostname'>, iphoneApp: boolean): TraktWay[] {
  if (protocol !== 'https:' && !LOCAL_HOSTS.includes(hostname)) return ['code'];
  return iphoneApp ? ['code', 'redirect'] : ['redirect', 'code'];
}
