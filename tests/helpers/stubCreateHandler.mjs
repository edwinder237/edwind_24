// Stand-in for src/lib/api/createHandler.js in route tests: returns the
// route's configuration, so tests call e.g. route.GET(req, res) directly.
// `made` keeps them in order, for a route whose default export wraps its handler.
export const made = [];
export function createHandler(config) {
  made.push(config);
  return config;
}
export default createHandler;
