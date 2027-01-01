/**
 * The place for a record at the end of its list: a module in its course, an activity in its module.
 * The lists show what has no place yet behind the others, so those get theirs first, in that order. In the
 * transaction that makes the record.
 *
 * @param {Object} table - Of the transaction, such as tx.activities
 * @param {string} place - Its field with the place, such as 'ActivityOrder'
 * @param {Object} list - Which records are in the list, such as { moduleId }
 * @returns {Promise<number>}
 */
export async function placeAtTheEnd(table, place, list) {
  const others = await table.findMany({ where: list, orderBy: [{ [place]: 'asc' }, { id: 'asc' }], select: { id: true, [place]: true } });
  let last = 0;
  for (const other of others) {
    last = other[place] ?? last + 1;
    if (other[place] === null) await table.update({ where: { id: other.id }, data: { [place]: last } });
  }
  return last + 1;
}
