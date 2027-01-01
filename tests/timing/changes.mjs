// What of two sets is worth a look: another answer, more questions, or clearly more time. The same code twice can differ by
// about a tenth, so a slower one counts from a third more, and from 4 ms on.
const slower = (before, after) => after > before * 1.35 && after - before > 4;

/** @returns {string[]} one line for each, with the slowest question of one that got slower */
export function changes(before, after) {
  return Object.entries(after).flatMap(([name, now]) => {
    const old = before[name];
    if (!old) return [];
    const quick = slower(old.first, now.first), later = slower(old.later, now.later);
    return [
      old.status !== now.status && `${name}: answers ${now.status}, before ${old.status}`,
      old.size !== now.size && `${name}: an answer of ${now.size} characters, before ${old.size}`,
      now.questions > old.questions && `${name}: ${now.questions} questions, before ${old.questions}`,
      (quick || later) && `${name}: SLOWER${quick ? '' : ' from the 6th time on'}, ${now.first} ms and later ${now.later}, before ${old.first} and ${old.later}. Its slowest question, ${now.slowest?.ms} ms: ${now.slowest?.query}`,
      (slower(now.first, old.first) || slower(now.later, old.later)) && `${name}: faster, ${now.first} ms and later ${now.later}, before ${old.first} and ${old.later}`
    ].filter(Boolean);
  });
}
