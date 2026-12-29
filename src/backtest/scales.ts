import { versions } from '../engine/scales.js';
import type { Variant } from './full.js';

/** The two scales, in the order of their table in SPEC §9.2. */
export const scales: Variant[] = (['standard', 'chance'] as const).map((name) => ({
  name,
  taste: ({ profile, vectors }, candidateIds) => versions[name].taste(profile, vectors, candidateIds),
}));
