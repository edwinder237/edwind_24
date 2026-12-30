// Stand-in for src/lib/api/createHandler.js in route tests: returns the
// route's configuration, so tests call e.g. route.GET(req, res) directly.
export function createHandler(config) {
  return config;
}
export default createHandler;
