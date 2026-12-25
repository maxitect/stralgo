// Held with its card, so that the posters of the next ones are in memory and show with no connection
const held = new WeakMap<object, HTMLImageElement[]>();

export function preload(card: object, sources: string[]) {
  held.set(
    card,
    sources.map((source) => {
      const image = new Image();
      image.referrerPolicy = 'no-referrer';
      image.src = source;
      return image;
    }),
  );
}
