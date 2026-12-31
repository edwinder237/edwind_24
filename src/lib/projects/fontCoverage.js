/**
 * Which letters a TrueType font has, read from its own character map, so text
 * can be checked before it is drawn. A letter the font lacks would otherwise
 * be drawn as a gap; printableText puts a neutral sign in its place.
 *
 * No dependencies: only the font's bytes are read.
 */

/** The sign shown for a letter the font doesn't have: a white square. */
export const MISSING_SIGN = '\u25A1';

/**
 * @param {Buffer|Uint8Array} bytes - A TrueType font file
 * @returns {(codePoint: number) => boolean} Whether the font draws that code point
 */
export function fontCoverage(bytes) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const tables = data.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < tables; i += 1) {
    const record = 12 + i * 16;
    if (data.toString('latin1', record, record + 4) === 'cmap') cmap = data.readUInt32BE(record + 8);
  }
  if (cmap < 0) throw new Error('The font has no character map');

  // Prefer the full Unicode map (format 12), else the basic one (format 4)
  const subtables = data.readUInt16BE(cmap + 2);
  let format4 = -1;
  let format12 = -1;
  for (let i = 0; i < subtables; i += 1) {
    const record = cmap + 4 + i * 8;
    const platform = data.readUInt16BE(record);
    const encoding = data.readUInt16BE(record + 2);
    const offset = cmap + data.readUInt32BE(record + 4);
    const format = data.readUInt16BE(offset);
    if (format === 12 && (platform === 0 || (platform === 3 && encoding === 10))) format12 = offset;
    if (format === 4 && (platform === 0 || (platform === 3 && encoding === 1))) format4 = offset;
  }

  if (format12 >= 0) {
    const groups = [];
    const count = data.readUInt32BE(format12 + 12);
    for (let i = 0; i < count; i += 1) {
      const group = format12 + 16 + i * 12;
      groups.push([data.readUInt32BE(group), data.readUInt32BE(group + 4), data.readUInt32BE(group + 8)]);
    }
    return (codePoint) => groups.some(([start, end, glyph]) => codePoint >= start && codePoint <= end && glyph + codePoint - start !== 0);
  }

  if (format4 < 0) throw new Error('The font has no Unicode character map');
  const segments = data.readUInt16BE(format4 + 6) / 2;
  const ends = format4 + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const rangeOffsets = deltas + segments * 2;
  return (codePoint) => {
    if (codePoint > 0xffff) return false;
    for (let i = 0; i < segments; i += 1) {
      if (codePoint > data.readUInt16BE(ends + i * 2)) continue;
      const start = data.readUInt16BE(starts + i * 2);
      if (codePoint < start) return false;
      const delta = data.readInt16BE(deltas + i * 2);
      const rangeOffset = data.readUInt16BE(rangeOffsets + i * 2);
      if (rangeOffset === 0) return ((codePoint + delta) & 0xffff) !== 0;
      const glyphAt = rangeOffsets + i * 2 + rangeOffset + (codePoint - start) * 2;
      const glyph = data.readUInt16BE(glyphAt);
      return glyph !== 0 && ((glyph + delta) & 0xffff) !== 0;
    }
    return false;
  };
}

const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });

/**
 * The text as the font can draw it: each character (as a reader sees it:
 * an emoji with its joiners counts as one) that the font lacks becomes the
 * missing sign. Line breaks and spaces stay.
 * @param {unknown} text
 * @param {(codePoint: number) => boolean} covers
 * @param {string} [missingSign]
 */
export function printableText(text, covers, missingSign = MISSING_SIGN) {
  const value = text === null || text === undefined ? '' : String(text);
  let out = '';
  for (const { segment } of segmenter.segment(value)) {
    if (/^\s+$/.test(segment)) { out += segment; continue; }
    const drawable = [...segment].every((char) => covers(char.codePointAt(0)));
    out += drawable ? segment : missingSign;
  }
  return out;
}
