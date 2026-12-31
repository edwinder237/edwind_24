// The picture check writes made-up data, so it only accepts a database server
// on this machine. Anything else is refused before a connection is opened.
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export function isLocalDatabase(address) {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  // Nothing after "?": a "host" there would win over the one in the address
  return /^postgres(ql)?:$/.test(url.protocol) && LOCAL_HOSTS.includes(url.hostname) && !url.search;
}

/** The address of the local server, or an error that does not repeat the address: it can hold a password. */
export function requireLocalDatabase(address) {
  if (!address) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL server on this machine.');
  if (!isLocalDatabase(address)) throw new Error('TEST_DATABASE_URL is not a plain address on this machine (localhost or 127.0.0.1). Nothing was written.');
  return address;
}

export function databaseAddress(server, name) {
  const url = new URL(requireLocalDatabase(server));
  url.pathname = `/${name}`;
  return url.href;
}
