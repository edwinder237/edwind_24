// The text of a PDF made by react-pdf (pdfkit), page by page, for tests: enough to find names in it.
// Reads the objects, unpacks the compressed streams, and decodes each piece of text through the
// character map (ToUnicode) of the font it is written in. One line per text piece.
import { inflateSync } from 'node:zlib';

function objects(pdf) {
  const text = pdf.toString('latin1');
  const found = new Map();
  for (const match of text.matchAll(/(\d+) 0 obj([\s\S]*?)endobj/g)) {
    const body = match[2];
    const stream = body.match(/stream\r?\n([\s\S]*?)\r?\nendstream/);
    let data = null;
    if (stream) {
      const raw = Buffer.from(stream[1], 'latin1');
      try { data = /FlateDecode/.test(body) ? inflateSync(raw).toString('latin1') : stream[1]; } catch { data = null; }
    }
    found.set(Number(match[1]), { dict: stream ? body.slice(0, stream.index) : body, data });
  }
  return found;
}

function characterMap(source) {
  const map = new Map();
  const hex = (value) => String.fromCodePoint(...(value.match(/.{4}/g) || []).map((unit) => parseInt(unit, 16)));
  for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, code, unicode] of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(code, 16), hex(unicode));
  }
  for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, from, to, rest] of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F]+>)/g)) {
      const first = parseInt(from, 16);
      const last = parseInt(to, 16);
      if (rest.startsWith('[')) {
        [...rest.matchAll(/<([0-9a-fA-F]+)>/g)].forEach(([, unicode], i) => map.set(first + i, hex(unicode)));
      } else {
        const start = parseInt(rest.slice(1, -1), 16);
        for (let code = first; code <= last; code += 1) map.set(code, String.fromCodePoint(start + code - first));
      }
    }
  }
  return map;
}

/** @returns {string[][]} For each page, its text pieces in order */
export function pdfPagesText(pdf) {
  const all = objects(pdf);
  // Font names (F1, F2...) to their character maps, from every resources dictionary
  const fonts = new Map();
  for (const { dict } of all.values()) {
    for (const [, block] of dict.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
      for (const [, name, id] of block.matchAll(/\/(\w+)\s+(\d+) 0 R/g)) {
        const font = all.get(Number(id));
        const toUnicode = font?.dict.match(/\/ToUnicode\s+(\d+) 0 R/);
        const map = toUnicode ? all.get(Number(toUnicode[1]))?.data : null;
        if (map) fonts.set(name, characterMap(map));
      }
    }
  }
  const pages = [];
  for (const { dict } of all.values()) {
    if (!/\/Type\s*\/Page\b/.test(dict)) continue;
    const contents = dict.match(/\/Contents\s+(\d+) 0 R/);
    const stream = contents ? all.get(Number(contents[1]))?.data ?? '' : '';
    const pieces = [];
    let map = new Map();
    for (const [, font, show] of stream.matchAll(/\/(\w+)\s+[\d.]+\s+Tf|(\[[^\]]*\]\s*TJ|<[0-9a-fA-F]*>\s*Tj)/g)) {
      if (font) { map = fonts.get(font) ?? new Map(); continue; }
      const codes = [...show.matchAll(/<([0-9a-fA-F]*)>/g)].flatMap(([, hex]) => (hex.match(/.{4}/g) || []).map((unit) => parseInt(unit, 16)));
      pieces.push(codes.map((code) => map.get(code) ?? '').join(''));
    }
    pages.push(pieces);
  }
  return pages;
}
