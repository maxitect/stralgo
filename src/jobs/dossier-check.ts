import type { z } from 'zod';
import { params } from '../engine/params.js';
import { dossierReplySchema } from '../sources/dossier.js';
import type { composeDossierInput, Side } from './dossier-input.js';

type Titles = ReturnType<typeof composeDossierInput>['titles'];
type Reply = z.infer<typeof dossierReplySchema>;
type List = 'works' | 'fails' | 'exceptions' | 'guesses';

const LISTS: { key: List; heading: string; sides?: Side[]; min: number }[] = [
  { key: 'works', heading: 'What works', sides: ['liked'], min: params.dossier_refresh_point_min_titles },
  { key: 'fails', heading: 'What does not', sides: ['against'], min: params.dossier_refresh_point_min_titles },
  { key: 'exceptions', heading: 'Exceptions', sides: ['liked', 'against', 'differ'], min: 1 },
  { key: 'guesses', heading: 'Guesses, not yet shown', min: 0 },
];

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Why a line of the reply cannot stand, or nothing. A title belongs in the titles list, where it can be checked, so a
 * line may not quote, date or name one. A one-word name is not looked for: it is too often an ordinary word.
 */
function fault(text: string, max: number, names: RegExp | undefined): string | undefined {
  if (!/[\p{L}\p{N}]/u.test(text)) return 'is blank';
  if (text.length > max) return 'is too long';
  if (/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(text)) return 'is not one line';
  if (/^\s*[#=]/.test(text)) return 'starts like a heading';
  if (/["“”«»]|\((19|20)\d\d\)/.test(text) || names?.test(text)) return 'names a title outside the titles list';
}

/**
 * Checks a reply against its input and writes it out (SPEC §7.4). A reason names the place that failed and never what
 * it says: it goes to the logs and to `job_runs`.
 */
export function checkDossierReply(text: string, titles: Titles) {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('The reply is not JSON');
  }
  const parsed = dossierReplySchema.safeParse(json);
  if (!parsed.success) throw new Error('The reply does not match the schema');
  const reply: Reply = parsed.data;

  const phrases = [...new Set([...titles.values()].map(({ name }) => name).filter((name) => /\S\s+\S/.test(name)))];
  const names = phrases.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(${phrases.map(escaped).join('|')})(?![\\p{L}\\p{N}])`, 'u')
    : undefined;
  const check = (where: string, line: string, max: number) => {
    const why = fault(line, max, names);
    if (why) throw new Error(`The reply's ${where} ${why}`);
  };
  check('basis', reply.basis, params.dossier_refresh_point_max_chars);
  check('change line', reply.change, params.dossier_note_max_chars);

  const sections = LISTS.flatMap(({ key, heading, sides, min }) => {
    const points = reply[key];
    if (points.length > params.dossier_refresh_max_points) throw new Error(`The reply's ${key} list is too long`);
    const lines = points.map(({ point, titles: refs }, index) => {
      const where = `${key} point ${index + 1}`;
      check(where, point, params.dossier_refresh_point_max_chars);
      const unique = [...new Set(refs)];
      if (unique.length < min) throw new Error(`The reply's ${where} rests on too few titles`);
      if (unique.length > params.dossier_refresh_point_max_titles) throw new Error(`The reply's ${where} has too many titles`);
      const labels = unique.map((ref) => {
        const title = titles.get(ref);
        if (!title) throw new Error(`The reply's ${where} names a title that is not in the input`);
        if (sides && !sides.includes(title.side)) {
          throw new Error(`The reply's ${where} puts a title on the wrong side`);
        }
        return title.label;
      });
      return `- ${point.trim()}${labels.length ? ` [${labels.join('; ')}]` : ''}`;
    });
    return lines.length ? [[heading, ...lines].join('\n')] : [];
  });
  if (!sections.length) throw new Error('The reply says nothing');

  const body = [reply.basis.trim(), ...sections].join('\n\n');
  if (body.length > params.dossier_max_chars) throw new Error('The dossier written out is too long');
  return { body, note: reply.change.trim() };
}
