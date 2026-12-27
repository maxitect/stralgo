import { titleType } from '../db/schema/index.js';
import { splitRowId } from '../engine/rows.js';

/** The rows a viewer sees: the shared ones, the picks, their own and `because` (SPEC §2.3). */
export const servingRows = (slug: string) => [
  'picks',
  'because',
  ...['for-us', `for-${slug}`].flatMap((id) => titleType.enumValues.map((type) => splitRowId(id, type))),
];
