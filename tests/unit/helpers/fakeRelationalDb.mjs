// A small in-memory stand-in for the database that understands the parts of a
// query these tests need: `where` on fields and on related records, `include`
// with its own `where`, and simple writes. Tables and their links are declared
// by the test.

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
      if (link.many) {
        const names = Object.keys(filter || {});
        if (names.length === 0 || names.some(name => !['some', 'none'].includes(name))) throw new Error(`only "some" and "none" are supported on the list ${model}.${key}`);
        return names.every(name => related(model, row, key).some(other => matches(link.model, other, filter[name])) === (name === 'some'));
      }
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
    const find = ({ where, include, select, distinct } = {}) =>
      (data[model] || [])
        .filter(row => matches(model, row, where))
        .filter((row, i, rows) => !distinct || rows.findIndex(other => distinct.every(field => other[field] === row[field])) === i)
        .map(row => withIncludes(model, row, include || linksOf(model, select)));
    const table = () => (data[model] = data[model] || []);
    const create = async ({ data: values }) => {
      const row = { id: Math.max(0, ...table().map(existing => Number(existing.id) || 0)) + 1, ...values };
      table().push(row);
      return { ...row };
    };
    // A table may declare its unique field groups as `$unique: [['fieldA', 'fieldB']]`
    const isDuplicate = values =>
      (schema[model].$unique || []).some(fields => table().some(row => fields.every(field => row[field] === values[field])));
    const createSeveral = async ({ data: rows, skipDuplicates = false }) => {
      const created = [];
      for (const values of rows) {
        if (isDuplicate(values)) {
          if (skipDuplicates) continue;
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        created.push(await create({ data: values }));
      }
      return created;
    };
    db[model] = {
      create,
      deleteMany: async ({ where } = {}) => {
        const keep = table().filter(row => !matches(model, row, where));
        const count = table().length - keep.length;
        data[model] = keep;
        return { count };
      },
      // where is one compound key: { keyName: { fieldA, fieldB } }
      upsert: async ({ where, update, create: values }) => {
        const [fields] = Object.values(where);
        const row = table().find(existing => Object.entries(fields).every(([field, value]) => existing[field] === value));
        if (!row) return create({ data: values });
        Object.assign(row, update);
        return { ...row };
      },
      createMany: async query => ({ count: (await createSeveral(query)).length }),
      createManyAndReturn: createSeveral,
      updateMany: async ({ where, data: values }) => {
        const rows = table().filter(row => matches(model, row, where));
        rows.forEach(row => Object.assign(row, values));
        return { count: rows.length };
      },
      count: async query => find(query).length,
      findFirst: async query => find(query)[0] || null,
      findMany: async query => {
        const rows = find(query);
        const [[field, direction] = []] = Object.entries(query?.orderBy || {});
        return field ? rows.sort((a, b) => (a[field] > b[field] ? 1 : -1) * (direction === 'desc' ? -1 : 1)) : rows;
      }
    };
  }
  // All or nothing: when the step throws, every table goes back to what it was
  db.$transaction = async run => {
    const before = structuredClone(data);
    try {
      return await run(db);
    } catch (error) {
      for (const key of Object.keys(data)) delete data[key];
      Object.assign(data, before);
      throw error;
    }
  };
  return db;
}
