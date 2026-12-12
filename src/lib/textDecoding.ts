/**
 * Turning uploaded bytes into text when UTF-8 is not the answer. The harness decodes bytes as
 * UTF-8 only; these cover the files it would garble:
 *
 * - a byte order mark: UTF-16 LE / BE ("Unicode text" exports), or UTF-8;
 * - a charset the file declares (`<meta charset>`, `<?xml encoding?>`), for spreadsheet exports;
 * - Hebrew in Windows-1255 (older Israeli bank and broker exports): bytes that are not valid UTF-8
 *   but read cleanly as Windows-1255, with Hebrew words in them.
 */

const HEBREW_LETTER = /[\u05d0-\u05ea]/g;
/** A Hebrew letter glued to a Latin one: rare in Hebrew text, typical of Latin-1 read as Windows-1255 ("café" → "cafי"). */
const MIXED_WORD = /[\u05d0-\u05ea][A-Za-z]|[A-Za-z][\u05d0-\u05ea]/g;

/** Text that reads as Hebrew: Hebrew letters, and almost none of them inside Latin words. */
export function looksLikeHebrew(text: string): boolean {
  const letters = text.match(HEBREW_LETTER)?.length ?? 0;
  if (letters === 0) return false;
  const mixed = text.match(MIXED_WORD)?.length ?? 0;
  return mixed * 10 <= letters;
}

/** A decoder for this label, or undefined when the browser does not know it. */
function decoderFor(label: string, fatal: boolean): TextDecoder | undefined {
  try {
    return new TextDecoder(label.trim().toLowerCase(), { fatal });
  } catch {
    return undefined;
  }
}

/** The text of a byte order mark's encoding, or undefined when there is no mark. */
function byBom(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes);
  return undefined;
}

/** The text when the bytes are valid UTF-8, else undefined. */
function strictUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** The text when the bytes read cleanly as Windows-1255 and as Hebrew (see {@link looksLikeHebrew}), else undefined. */
function hebrew1255(bytes: Uint8Array): string | undefined {
  try {
    const text = decoderFor("windows-1255", true)?.decode(bytes);
    return text !== undefined && looksLikeHebrew(text) ? text : undefined;
  } catch {
    return undefined; // a byte Windows-1255 does not define
  }
}

/**
 * Decode a spreadsheet export: its byte order mark, else the charset it declares (a UTF-16 label
 * without a mark is ignored: the declaration was read as ASCII), else UTF-8, else Hebrew
 * Windows-1255, else UTF-8 with replacement characters.
 */
export function decodeText(bytes: Uint8Array, declared?: string): string {
  const bom = byBom(bytes);
  if (bom !== undefined) return bom;
  // TextDecoder says what a label means ("unicode" and "ucs-2" are UTF-16 too).
  const decoder = declared ? decoderFor(declared, false) : undefined;
  if (decoder && decoder.encoding !== "utf-8" && !decoder.encoding.startsWith("utf-16")) return decoder.decode(bytes);
  return strictUtf8(bytes) ?? hebrew1255(bytes) ?? new TextDecoder("utf-8").decode(bytes);
}

/**
 * The text of an uploaded text file when plain UTF-8 decoding would garble it (UTF-16 with a byte
 * order mark, or Hebrew in Windows-1255), else undefined: the harness decodes the bytes itself.
 */
export function decodeUploadText(bytes: Uint8Array): string | undefined {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return byBom(bytes);
  if (strictUtf8(bytes) !== undefined) return undefined;
  return hebrew1255(bytes);
}
