/** A file that is refused whole. The message is shown to whoever sent it, and holds no line of the file. */
export class FileRefused extends Error {}

/**
 * The records of a CSV file (RFC 4180): quoted fields, doubled quotes, commas and line breaks inside quotes, a byte
 * order mark and both line endings. An empty line is no record.
 */
export function readCsv(text: string): string[][] {
  // PostgreSQL stores none, and a file in UTF-16 is full of them
  if (text.includes('\0')) throw new FileRefused('The file is not text in UTF-8.');
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    if (record.length > 1 || record[0]) records.push(record);
    record = [];
  };
  for (let at = text.startsWith('\uFEFF') ? 1 : 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[at + 1] === '"') {
        field += '"';
        at += 1;
      } else quoted = false;
    } else if (char === '"' && !field) quoted = true;
    else if (char === ',') endField();
    else if (char === '\n') endRecord();
    else if (char !== '\r' || text[at + 1] !== '\n') field += char;
  }
  if (quoted) throw new FileRefused('The file ends inside a quoted field, so it is not whole.');
  if (field || record.length) endRecord();
  return records;
}
