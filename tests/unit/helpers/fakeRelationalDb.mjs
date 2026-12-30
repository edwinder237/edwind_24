// A small in-memory stand-in for the database that understands the parts of a
// query these tests need: `where` on fields and on related records, and
// `include` with its own `where`. Tables and their links are declared by the test.

function matchesField(stored, filter) {
  if (filter === null || typeof filter !== 'object' || filter instanceof Date) return stored === filter;
  if ('in' in filter && !filter.in.includes(stored)) return false;
  if ('not' in filter && stored === filter.not) return false;
  if ('equals' in filter) {
    const same = filter.mode === 'insensitive'
      ? String(stored).toLowerCase() === String(filter.equals).toLowerCase()
      : stored === filter.equals;
    if (!same) return false;
  }
  return true;
}

export function createFakeDb(schema, data) {
  const related = (model, row, name) => {
    const link = schema[model][name];
    const rows = data[link.model] || [];
    return link.many
      ? rows.filter(other => other[link.their] === row[link.our])
      : rows.find(other => other[link.their] === row[link.our]) || null;
  };

  const matches = (model, row, where = {}) =>
    Object.entries(where).every(([key, filter]) => {
      if (filter === undefined) return true;
      const link = schema[model]?.[key];
      if (!link) return matchesField(row[key], filter);
      if (link.many) throw new Error(`where on the list ${model}.${key} is not supported by this stand-in`);
      const other = related(model, row, key);
      return other !== null && matches(link.model, other, filter);
    });

  const linksOf = (model, select) =>
    Object.fromEntries(Object.entries(select || {}).filter(([key]) => schema[model]?.[key]));

  const withIncludes = (model, row, include) => {
    const result = { ...row };
    for (const [key, wanted] of Object.entries(include || {})) {
      if (!wanted) continue;
      const link = schema[model]?.[key];
      if (!link) throw new Error(`unknown link ${model}.${key}`);
      const options = wanted === true ? {} : wanted;
      // A select names fields too; only its links matter here
      const nested = options.include || linksOf(link.model, options.select);
      if (link.many) {
        result[key] = related(model, row, key)
          .filter(other => matches(link.model, other, options.where))
          .map(other => withIncludes(link.model, other, nested));
      } else {
        const other = related(model, row, key);
        result[key] = other ? withIncludes(link.model, other, nested) : null;
      }
    }
    return result;
  };

  const db = {};
  for (const model of Object.keys(schema)) {
    const find = ({ where, include, select } = {}) =>
      (data[model] || [])
        .filter(row => matches(model, row, where))
        .map(row => withIncludes(model, row, include || linksOf(model, select)));
    db[model] = {
      findFirst: async query => find(query)[0] || null,
      findMany: async query => {
        const rows = find(query);
        const [[field, direction] = []] = Object.entries(query?.orderBy || {});
        return field ? rows.sort((a, b) => (a[field] > b[field] ? 1 : -1) * (direction === 'desc' ? -1 : 1)) : rows;
      }
    };
  }
  return db;
}
