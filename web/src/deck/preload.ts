// Held with its card, so that the pictures of the next ones are in memory and show with no connection
const held = new WeakMap<object, HTMLImageElement[]>();

export function preload(card: object, sources: string[], onError?: () => void) {
  held.set(
    card,
    sources.map((source) => {
      const image = new Image();
      image.referrerPolicy = 'no-referrer';
      if (onError) image.onerror = onError;
      image.src = source;
      return image;
    }),
  );
}
