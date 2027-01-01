// Run with: node --test tests/unit/sharedClient.test.mjs
// A route asks the database through req.db, which puts the organization into every question (src/lib/api/scopedDb.js).
// Those in sharedClient.baseline.json still do that themselves, with the guards and scopedQueries.js, and
// otherOrganization.test.mjs asks each one that takes a record's number for another organization's. That list may only
// get shorter: a new route on the shared client fails, and so does a listed one that is on req.db now. Then take it off.
// Three of training-recipients wait for the owner: fetch-participants, fetchActivity and fetchSingle. Through req.db their
// figures would leave out deleted records, and whether they should is the owner's to say.
// Those in sharedClient.stays.json stay there, each under its reason. Most ask about what isn't in req.db, because it is of
// the organization itself or of the signed-in person, and not of a sub-organization, or count the links of every
// organization in one question (linkedFromElsewhere.test.mjs): otherOrganization.test.mjs looks at every question they ask.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findRoutesOnSharedClient, usesSharedClient } from '../helpers/sharedClient.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const stays = Object.values(read('./sharedClient.stays.json')).flat();
const listed = [...read('./sharedClient.baseline.json'), ...stays];

test('a route asks the database through req.db, or is on the list of those that don\'t yet', async () => {
  const now = await findRoutesOnSharedClient(new URL('../../', import.meta.url));
  assert.deepEqual(now.filter((file) => !listed.includes(file)), [], 'Use req.db: req.db.events.findFirst({ where: { id } }). How it works is in src/lib/api/scopedDb.js. These use the shared client or req.db.$raw:');
  assert.deepEqual(listed.filter((file) => !now.includes(file)), [], 'These are on req.db now, or are gone: take them off tests/unit/sharedClient.baseline.json or sharedClient.stays.json.');
  assert.deepEqual(listed.filter((file, i) => listed.indexOf(file) !== i), [], 'listed twice');
});

test('the finder sees the shared client however it is brought in, and nothing else', () => {
  const route = 'export default createHandler({ GET: async (req) => req.db.rooms.findMany() })';
  for (const code of [`import prisma from '../../../lib/prisma';\n${route}`, `import db from "../../lib/prisma.js";\n${route}`, `const { default: prisma } = await import('../../lib/prisma');\n${route}`, route.replace('db.rooms', 'db.$raw.rooms')]) assert.equal(usesSharedClient(code), true, code);
  for (const code of [route, `// import prisma from '../../../lib/prisma';\n${route}`, `import prisma from '../../../lib/prisma';\nexport default createHandler({ scope: 'public', GET: () => prisma })`, `import { x } from '../../../lib/prisma/tenancy.js';\n${route}`]) assert.equal(usesSharedClient(code), false, code);
});
