// What changed between two readings of the same screen, element by element.
// A reading is the list take.mjs writes: [element, text, x, y, then its look].
const LOOK = ['width', 'height', 'colour', 'background', 'font', 'padding', 'margin', 'border', 'corners', 'shadow', 'opacity', 'image'];

const place = ({ element, text, x, y, look: [width, height] }) => [element.split('.')[0], text, x, y, width, height].join('|');

// How an element is found again in the other reading, the surest way first. Several alike pair up in the order of the page.
const SAME_ELEMENT = [
  (item) => `${item.element}|${place(item)}`,
  place, // other class names: a new version of a package can rename them
  ({ element, text }) => `${element}|${text.replace(/\d+/g, '#')}` // elsewhere on the page, or another size
];

export function differences(before, after) {
  let [old, now] = [before, after].map((rows) => rows.map(([element, text, x, y, ...look]) => ({ element, text, x, y, look })));
  const pairs = [];
  for (const key of SAME_ELEMENT) {
    const waiting = Map.groupBy(now, key);
    old = old.filter((was) => {
      const is = waiting.get(key(was))?.shift();
      if (is) pairs.push([was, is]);
      return !is;
    });
    const left = new Set([...waiting.values()].flat());
    now = now.filter((item) => left.has(item));
  }

  const changes = [...old.map(({ element }) => `gone: ${element}`), ...now.map(({ element }) => `new: ${element}`)];
  for (const [was, is] of pairs) {
    LOOK.forEach((property, i) => {
      const [a, b] = [was.look[i], is.look[i]];
      if (typeof a === 'number' ? Math.abs(a - b) > 1 : a !== b) changes.push(`${property}: ${was.element}: ${a} → ${b}`);
    });
  }
  return {
    changes,
    moved: pairs.filter(([was, is]) => Math.abs(was.x - is.x) > 1 || Math.abs(was.y - is.y) > 1).length,
    renamed: pairs.filter(([was, is]) => was.element !== is.element).length
  };
}
