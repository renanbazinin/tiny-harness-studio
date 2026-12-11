/**
 * Read entries out of a ZIP archive (an `.xlsx` is one) with the browser's own
 * `DecompressionStream("deflate-raw")`: no library. Reads the central directory, so entries
 * written with a data descriptor work; ZIP64 sizes and offsets are read from the extra field.
 * Encrypted entries and methods other than stored (0) and deflate (8) are refused.
 */

/** An entry larger than this, unpacked, is refused as too large (a RangeError, like other too-large files). */
export const MAX_ZIP_ENTRY_BYTES = 256 * 1024 * 1024;

export type ZipEntry = {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
};

export const isZip = (bytes: Uint8Array): boolean =>
  bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** The archive's entries by name (from the central directory). Throws on a broken archive. */
export function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const data = view(bytes);
  let eocd = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at -= 1) {
    if (data.getUint32(at, true) === EOCD) {
      eocd = at;
      break;
    }
  }
  if (eocd === -1) throw new Error("Not a ZIP archive: no end of central directory.");
  let count = data.getUint16(eocd + 10, true);
  let offset = data.getUint32(eocd + 16, true);
  // ZIP64: the end-of-central-directory locator sits just before the record.
  if ((count === 0xffff || offset === 0xffffffff) && eocd >= 20 && data.getUint32(eocd - 20, true) === 0x07064b50) {
    const record = Number(data.getBigUint64(eocd - 12, true));
    if (record + 56 <= bytes.length && data.getUint32(record, true) === 0x06064b50) {
      count = Number(data.getBigUint64(record + 32, true));
      offset = Number(data.getBigUint64(record + 48, true));
    }
  }
  const decoder = new TextDecoder("utf-8");
  const entries = new Map<string, ZipEntry>();
  let at = offset;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || data.getUint32(at, true) !== CENTRAL) throw new Error("Broken ZIP central directory.");
    const flags = data.getUint16(at + 8, true);
    const method = data.getUint16(at + 10, true);
    let compressedSize = data.getUint32(at + 20, true);
    let size = data.getUint32(at + 24, true);
    const nameLength = data.getUint16(at + 28, true);
    const extraLength = data.getUint16(at + 30, true);
    const commentLength = data.getUint16(at + 32, true);
    let localHeaderOffset = data.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    // ZIP64 extended information: the 0xFFFFFFFF fields, in this order.
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = data.getUint16(extra, true);
      const length = data.getUint16(extra + 2, true);
      if (id === 0x0001) {
        let field = extra + 4;
        if (size === 0xffffffff) {
          size = Number(data.getBigUint64(field, true));
          field += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = Number(data.getBigUint64(field, true));
          field += 8;
        }
        if (localHeaderOffset === 0xffffffff) localHeaderOffset = Number(data.getBigUint64(field, true));
      }
      extra += 4 + length;
    }
    entries.set(name.replace(/\\/g, "/"), { name, method, flags, compressedSize, size, localHeaderOffset });
    at = extraEnd + commentLength;
  }
  return entries;
}

/** Inflate, counting as it goes: an entry that unpacks past the limit stops there (sizes can lie). */
async function inflateRaw(data: Uint8Array, name: string): Promise<Uint8Array> {
  const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_ZIP_ENTRY_BYTES) {
      await reader.cancel();
      throw new RangeError(`${name} is too large to unpack in the browser.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** The unpacked bytes of one entry. */
export async function readZipEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.flags & 0x1) throw new Error(`${entry.name} is encrypted.`);
  if (entry.size > MAX_ZIP_ENTRY_BYTES) throw new RangeError(`${entry.name} is too large to unpack in the browser.`);
  const data = view(bytes);
  const at = entry.localHeaderOffset;
  if (at + 30 > bytes.length || data.getUint32(at, true) !== LOCAL) throw new Error(`Broken ZIP entry ${entry.name}.`);
  const start = at + 30 + data.getUint16(at + 26, true) + data.getUint16(at + 28, true);
  const packed = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return packed;
  if (entry.method === 8) return inflateRaw(packed, entry.name);
  throw new Error(`${entry.name} uses an unsupported compression method (${entry.method}).`);
}
