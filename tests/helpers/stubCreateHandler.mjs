import { accepting } from '../../src/lib/api/accepts.js';

// Stand-in for src/lib/api/createHandler.js in route tests: returns the
// route's configuration, so tests call e.g. route.GET(req, res) directly.
// What a method accepts is checked here as well: it is part of the route.
// `made` keeps them in order, for a route whose default export wraps its handler.
export const made = [];
export function createHandler(config) {
  const route = { ...config };
  for (const [method, rules] of Object.entries(config.accepts ?? {})) route[method] = accepting(rules, config[method]);
  made.push(route);
  return route;
}
export default createHandler;
