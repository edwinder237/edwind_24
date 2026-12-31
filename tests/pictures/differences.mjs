// What changed between two readings of the same screen, element by element.
// A reading is the list take.mjs writes: [element, text, x, y, then its look].
const LOOK = ['width', 'height', 'colour', 'background', 'font', 'padding', 'margin', 'border', 'corners', 'shadow', 'opacity', 'image'];

/** The nth element with the same tag, classes and text is the same element in both readings. */
function byElement(rows) {
  const seen = new Map();
  return new Map(rows.map(([element, text, x, y, ...look]) => {
    const name = `${element} "${text.replace(/\d+/g, '#')}"`;
    const nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    return [`${name} ${nth}`, { element, x, y, look }];
  }));
}

export function differences(before, after) {
  const [old, now] = [byElement(before), byElement(after)];
  const changes = [];
  let moved = 0;
  for (const [name, was] of old) {
    const is = now.get(name);
    if (!is) {
      changes.push(`gone: ${was.element}`);
      continue;
    }
    if (Math.abs(was.x - is.x) > 1 || Math.abs(was.y - is.y) > 1) moved += 1;
    LOOK.forEach((property, i) => {
      const [a, b] = [was.look[i], is.look[i]];
      if (typeof a === 'number' ? Math.abs(a - b) > 1 : a !== b) changes.push(`${property}: ${was.element}: ${a} → ${b}`);
    });
  }
  for (const [name, is] of now) if (!old.has(name)) changes.push(`new: ${is.element}`);
  return { changes, moved };
}
