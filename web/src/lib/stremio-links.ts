type Type = 'movie' | 'series';

// A film has one video, which the link names, so that Stremio opens its streams. A series opens on its episodes
const detail = (type: Type, id: string) => `detail/${type}/${id}${type === 'movie' ? `/${id}` : ''}`;

/** The title's page in the Stremio app, where it is installed. */
export const appLink = (type: Type, id: string) => `stremio:///${detail(type, id)}`;

export const webLink = (type: Type, id: string) => `https://web.stremio.com/#/${detail(type, id)}`;

/** Opens the app, which asks whether to install the addon. It then calls the addon over HTTPS, whatever address it had. */
export const installLink = (address: string) => (address.startsWith('https://') ? address.replace('https:', 'stremio:') : undefined);
