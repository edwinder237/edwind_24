// Run with: node --test tests/unit/calendarEncryption.test.mjs
// Calendar token encryption: values round-trip, and decrypt refuses an
// authentication tag that is not the full 16 bytes or any tampering.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.CALENDAR_TOKEN_ENCRYPTION_KEY = 'a'.repeat(64); // test key only

const { encrypt, decrypt } = await import('../../src/lib/calendar/encryption.js');

test('a value round-trips', () => {
  const value = 'refresh-token-example';
  const sealed = encrypt(value);
  assert.notEqual(sealed, value);
  assert.equal(decrypt(sealed), value);
  assert.equal(Buffer.from(sealed.split(':')[1], 'base64').length, 16, 'encrypt writes a 16-byte tag');
});

test('a shortened authentication tag is refused', () => {
  const [iv, tag, data] = encrypt('refresh-token-example').split(':');
  const full = Buffer.from(tag, 'base64');
  for (const length of [4, 8, 12, 15]) {
    const short = full.subarray(0, length).toString('base64');
    assert.throws(() => decrypt(`${iv}:${short}:${data}`), `tag of ${length} bytes`);
  }
  const long = Buffer.concat([full, Buffer.from([0])]).toString('base64');
  assert.throws(() => decrypt(`${iv}:${long}:${data}`));
});

test('a changed tag or changed data is refused', () => {
  const [iv, tag, data] = encrypt('refresh-token-example').split(':');
  const badTag = Buffer.from(tag, 'base64');
  badTag[0] ^= 1;
  assert.throws(() => decrypt(`${iv}:${badTag.toString('base64')}:${data}`));
  const badData = Buffer.from(data, 'base64');
  badData[0] ^= 1;
  assert.throws(() => decrypt(`${iv}:${tag}:${badData.toString('base64')}`));
  assert.throws(() => decrypt('not:valid'));
});
