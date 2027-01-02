import { crc32, inflateRawSync } from 'node:zlib';
import { expect } from 'vitest';

/** Every file of a ZIP, read by its index, with its checksum checked. For tests. */
export function unzip(file: Buffer): Map<string, string> {
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  const files = new Map<string, string>();
  let at = file.readUInt32LE(end + 16);
  for (let left = file.readUInt16LE(end + 10); left > 0; left -= 1) {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    const [crc, packed, size, name] = [file.readUInt32LE(at + 16), file.readUInt32LE(at + 20), file.readUInt32LE(at + 24), file.readUInt16LE(at + 28)];
    const local = file.readUInt32LE(at + 42);
    expect(file.readUInt32LE(local)).toBe(0x04034b50);
    const from = local + 30 + file.readUInt16LE(local + 26);
    const data = inflateRawSync(file.subarray(from, from + packed));
    expect([data.length, crc32(data)]).toEqual([size, crc]);
    files.set(file.subarray(at + 46, at + 46 + name).toString(), data.toString());
    at += 46 + name;
  }
  return files;
}
