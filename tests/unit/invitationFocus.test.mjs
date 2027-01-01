// Run with: node --test tests/unit/invitationFocus.test.mjs
// An invitation has the focus of the session's own day: the day it has in the project's time zone.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { register, syncBuiltinESMExports } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { createSchemaDb, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, OWN_CONTEXT } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// None is real, and nothing leaves this machine
for (const name of ['RESEND_API_KEY', 'WORKOS_API_KEY', 'STRIPE_SECRET_KEY']) process.env[name] = 'made-up';
let sent = [];
globalThis.fetch = async (request, options) => {
  const url = String(request?.url ?? request);
  if (!url.includes('resend')) return Response.json({ object: 'user', id: OWN_CONTEXT.userId, email: 'own-user@example.test' });
  sent.push(JSON.parse(options.body));
  return Response.json({ id: 'sent' });
};
http.request = https.request = () => { throw new Error('no test reaches the network'); };
syncBuiltinESMExports();
// The pauses between two emails, a hundred times shorter; and no cache keeps this file running
const { setInterval, setTimeout } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
globalThis.setTimeout = (work, pause, ...rest) => setTimeout(work, pause / 100, ...rest);

let store;
useAsSharedClient(() => store);
const { default: route } = await import('../../src/pages/api/projects/send-calendar-invites.js');

const serverClock = process.env.TZ;
test.afterEach(() => { if (serverClock === undefined) delete process.env.TZ; else process.env.TZ = serverClock; });

/** What the calendar file of the invitation says, for a session at this moment in a project of this time zone */
async function invitation(timezone, start) {
  store = createSchemaDb(twoOrganizations());
  const event = store.tables.events.find(({ id }) => id === 1951);
  Object.assign(event, { start: new Date(start), end: new Date(new Date(start).getTime() + 3600000), timezone });
  // Nobody asks the payment service for a plan that isn't paid there
  for (const subscription of store.tables.subscriptions) Object.assign(subscription, { stripeSubscriptionId: null, stripeCustomerId: null });
  store.tables.project_settings = [{ id: 1, projectId: 1301, timezone }];
  sent = [];
  const body = { projectId: 1301, groupIds: [1901], events: [{ id: 1951 }], dailyFocusData: { '2027-01-03': 'Sunday', '2027-01-04': 'Monday', '2027-01-05': 'Tuesday' } };
  const { statusCode, body: answer } = await callRoute(route, 'POST', { body, orgContext: structuredClone(OWN_CONTEXT) });
  assert.equal(statusCode, 200, JSON.stringify(answer));
  const [{ attachments }] = sent;
  const { content } = attachments.find(({ filename }) => filename.endsWith('.ics'));
  return Buffer.from(content, 'base64').toString('utf8').replace(/\r?\n /g, '');
}

for (const clock of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
  test(`a session on Monday has Monday's focus, with the server's clock on ${clock}`, async () => {
    process.env.TZ = clock;
    for (const [timezone, start] of [
      ['America/Toronto', '2027-01-04T05:00Z'], ['America/Toronto', '2027-01-05T00:30Z'], // 0:00 and 19:30
      ['Pacific/Auckland', '2027-01-03T20:00Z'], ['Pacific/Auckland', '2027-01-04T06:00Z'], // 9:00 and 19:00
      ['UTC', '2027-01-04T00:00Z'], ['UTC', '2027-01-04T23:30Z']
    ]) {
      assert.match(await invitation(timezone, start), /Daily Focus: Monday/, `${timezone} ${start}`);
    }
  });
}
