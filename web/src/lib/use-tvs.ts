import type { tvsSchema } from '@schema/tv';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { getJson } from './api';

export type Tv = z.infer<typeof tvsSchema>['tvs'][number];

// One read for a page's lifetime: a TV is paired on another page
let reading: Promise<Tv[]> | undefined;

/** The TVs a title can be opened on: none while they are being read, or where that failed. */
export function useTvs(): Tv[] {
  const [tvs, setTvs] = useState<Tv[]>([]);
  useEffect(() => {
    reading ??= getJson<z.infer<typeof tvsSchema>>('/api/tv').then(({ tvs: found }) => found);
    reading.then(setTvs, () => (reading = undefined));
  }, []);
  return tvs;
}
