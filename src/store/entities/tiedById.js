// Two items that sort the same (two sessions at the same time, two people or groups with the same name) keep the
// order they had with Redux Toolkit 1.9: by id, numbers first. Redux Toolkit 2 would otherwise keep them in the
// order they arrived, so the same list could show in a different order from one answer to the next.
export const tiedById = (a, b) => {
  const aNumber = typeof a.id === 'number';
  const bNumber = typeof b.id === 'number';
  if (aNumber && bNumber) return a.id - b.id;
  if (aNumber !== bNumber) return aNumber ? -1 : 1;
  return 0;
};
