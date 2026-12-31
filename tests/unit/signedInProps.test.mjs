// Run with: node --test tests/unit/signedInProps.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { signedInProps } from '../../src/lib/auth/signedInProps.js';
import { createSessionToken } from '../../src/lib/auth/sessionToken.js';
import { SESSION_COOKIE_NAME } from '../../src/lib/auth/sessionIdentity.js';

process.env.WORKOS_COOKIE_PASSWORD = 'unit-test-cookie-password-0123456789'; // made up
const open = (cookie) => signedInProps(() => ({ value: 'from the server' }))({ req: { headers: cookie ? { cookie } : {} }, res: { getHeader() {}, setHeader() {} } });

test('a verified session gets the page\'s values', async () => {
  assert.deepEqual(await open(`${SESSION_COOKIE_NAME}=${createSessionToken({ userId: 'user_made_up' })}`), { props: { value: 'from the server' } });
});

test('without one the page gets none: no session, one that is not ours, an older name only', async () => {
  for (const cookie of [undefined, `${SESSION_COOKIE_NAME}=made.up`, 'workos_user_id=user_made_up']) assert.deepEqual(await open(cookie), { props: {} });
});
