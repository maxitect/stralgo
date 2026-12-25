// "Ask me later" is kept on the phone: the title is asked about again a day later
const KEY = 'ask-later';
const LATER_MS = 24 * 60 * 60 * 1000;

type Kept = Record<string, number>;

function read(storage: () => Storage, now: number): Kept {
  try {
    const found = JSON.parse(storage().getItem(KEY) ?? '{}') as Kept;
    return Object.fromEntries(Object.entries(found).filter(([, until]) => until > now));
  } catch {
    return {};
  }
}

function write(storage: () => Storage, kept: Kept) {
  try {
    storage().setItem(KEY, JSON.stringify(kept));
  } catch {
    // Without storage the title is simply asked about again
  }
}

export const isPutOff = (storage: () => Storage, id: string, now = Date.now()) => id in read(storage, now);

export const putOff = (storage: () => Storage, id: string, now = Date.now()) =>
  write(storage, { ...read(storage, now), [id]: now + LATER_MS });

export function bringBack(storage: () => Storage, id: string, now = Date.now()) {
  const kept = read(storage, now);
  delete kept[id];
  write(storage, kept);
}
