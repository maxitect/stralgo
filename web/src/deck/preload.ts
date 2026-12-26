// Held with its card, so that the pictures of the next ones are in memory and show with no connection
const held = new WeakMap<object, HTMLImageElement[]>();

// Asked for in order, a few at a time: all at once, the picture on screen would wait for a share of every other
const AT_ONCE = 6;
const waiting: (() => void)[] = [];
let loading = 0;

function next() {
  while (loading < AT_ONCE && waiting.length) {
    loading += 1;
    waiting.shift()!();
  }
}

export function preload(card: object, sources: string[], onError?: () => void) {
  // What stands in for a picture that failed takes its turn, not a new one
  const again = held.has(card);
  held.set(
    card,
    sources.map((source) => {
      const image = new Image();
      image.referrerPolicy = 'no-referrer';
      const ended = (failed: boolean) => {
        loading -= 1;
        if (failed) onError?.();
        next();
      };
      image.onload = () => ended(false);
      image.onerror = () => ended(true);
      const start = () => void (image.src = source);
      if (again) waiting.unshift(start);
      else waiting.push(start);
      return image;
    }),
  );
  next();
}
