// A stand-in for the sign-in provider, loaded before the app by take.mjs and by
// nothing else. The app then has one made-up person signed in and stays on this
// machine: it answers on 127.0.0.1 only and reaches no outside service.
//
// It refuses to load where NODE_ENV is production or the database is not on
// this machine. (`next start` sets NODE_ENV for itself later, after this file.)
const net = require('node:net');
const { requireLocalDatabase } = require('./localDatabase.mjs');
const { START, PERSON, ORGANIZATION } = require('./madeUp.cjs');

if (process.env.NODE_ENV === 'production') throw new Error('The sign-in stand-in does not run in production.');
requireLocalDatabase(process.env.DATABASE_URL);

const hostOf = ([first, second]) => {
  const target = Array.isArray(first) ? first[0] : first;
  if (target && typeof target === 'object') return target.path ? 'socket file' : target.host;
  return typeof second === 'string' ? second : undefined;
};

const { listen } = net.Server.prototype;
net.Server.prototype.listen = function listenHereOnly(...args) {
  if (hostOf(args) !== '127.0.0.1') throw new Error('With the sign-in stand-in, the app listens on 127.0.0.1 only.');
  return listen.apply(this, args);
};

// Every connection Node opens (http, https, fetch) goes through here
const { connect } = net.Socket.prototype;
net.Socket.prototype.connect = function connectHereOnly(...args) {
  if ([undefined, 'socket file', 'localhost', '127.0.0.1', '::1'].includes(hostOf(args))) return connect.apply(this, args);
  process.nextTick(() => this.destroy(new Error('Outside services are off in the picture check.')));
  return this;
};

const when = new Date(START).toISOString();
const dates = { created_at: when, updated_at: when };
const user = { object: 'user', ...PERSON, email_verified: true, first_name: 'Local', last_name: 'Admin', profile_picture_url: null, ...dates };
const organization = { object: 'organization', ...ORGANIZATION, domains: [], ...dates };
const membership = {
  object: 'organization_membership', id: 'om_local', user_id: PERSON.id, organization_id: ORGANIZATION.id, organization_name: ORGANIZATION.name, status: 'active', role: { slug: 'admin' }, ...dates
};
const list = (data) => ({ object: 'list', data, list_metadata: { before: null, after: null } });

function answer(path) {
  if (path.endsWith('/organization_memberships')) return list([membership]);
  if (path.endsWith('/user_management/users')) return list([user]);
  if (/\/user_management\/users\/[^/]+$/.test(path)) return user;
  if (/\/organizations\/[^/]+$/.test(path)) return organization;
  return list([]);
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  return url.hostname === 'api.workos.com' ? Response.json(answer(url.pathname)) : realFetch(input, init);
};
