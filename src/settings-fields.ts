import { z } from 'zod';

// The checks of a setting's value, the same for `config.json` and for what the app saves (SPEC §10.8)

const isIanaZone = (zone: string): boolean => {
  if (/^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const isLanguageTag = (tag: string): boolean => {
  try {
    Intl.getCanonicalLocales(tag);
    return true;
  } catch {
    return false;
  }
};

export const name = z.string().min(1, { error: 'must not be empty' });
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: 'must be a time as HH:MM' });
export const region = z.string().regex(/^[A-Z]{2}$/, { error: 'must be a two-letter country code' });
export const language = z.string().refine(isLanguageTag, { error: 'must be a language tag such as en-US' });
export const timezone = z.string().refine(isIanaZone, { error: 'must be an IANA time zone' });
export const dollars = z.number({ error: 'must be a number' }).positive({ error: 'must be more than 0' });
// Trakt's ids are 64 characters today. The shape is left loose, as its documentation names none
export const traktClientId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{20,128}$/, { error: 'must be the client id as Trakt shows it: letters and digits, with no spaces' });
