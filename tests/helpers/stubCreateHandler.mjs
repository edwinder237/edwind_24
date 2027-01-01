import { accepting } from '../../src/lib/api/accepts.js';

// Stand-in for src/lib/api/createHandler.js in route tests: returns the
// route's configuration, so tests call e.g. route.GET(req, res) directly.
// What a method accepts is checked here as well: it is part of the route. And a request with an organization gets its
// req.db, unless the test gives one: on the shared client of the test (useAsSharedClient).
// `made` keeps them in order, for a route whose default export wraps its handler.
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
export const made = [];
export function createHandler(config) {
  const route = { ...config };
  for (const method of METHODS.filter((name) => typeof config[name] === 'function')) {
    const handler = accepting(config.accepts?.[method], config[method]);
    route[method] = (req, res) => {
      if (!req?.orgContext || 'db' in req) return handler(req, res);
      return import('../../src/lib/api/scopedDb.js').then(({ createScopedDb }) => {
        req.db = createScopedDb(req.orgContext);
        return handler(req, res);
      });
    };
  }
  made.push(route);
  return route;
}
export default createHandler;
