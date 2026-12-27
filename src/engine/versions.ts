import { params } from './params.js';
import type { Row } from './rows.js';

export type Side = 'present' | 'version';

/**
 * The titles that only one of the two puts in the first places of the rows a viewer sees, with the side that does
 * (SPEC §9.7). A title both hold there tells them apart by nothing, whichever row holds it.
 */
export function onlyOneSide(present: readonly Row[], version: readonly Row[], rowIds: readonly string[]) {
  const held = (rows: readonly Row[]) =>
    new Set(
      rows
        .filter(({ rowId }) => rowIds.includes(rowId))
        .flatMap(({ items }) => items.slice(0, params.version_depth).map(({ titleId }) => titleId)),
    );
  const [ofPresent, ofVersion] = [held(present), held(version)];
  const only = (side: Side, mine: ReadonlySet<string>, other: ReadonlySet<string>) =>
    [...mine].filter((titleId) => !other.has(titleId)).map((titleId) => ({ titleId, side }));
  return [...only('present', ofPresent, ofVersion), ...only('version', ofVersion, ofPresent)];
}
