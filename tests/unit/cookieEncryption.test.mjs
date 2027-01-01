// Run with: node --test tests/unit/cookieEncryption.test.mjs
// The encrypted cookies: what we made ourselves can be read, and nothing that was changed or shortened.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ENCRYPTION_SECRET = 'made-up-for-this-test';
const { decrypt, encrypt } = await import('../../src/lib/crypto/index.js');

const partsOf = (value) => Buffer.from(value, 'base64').toString().split(':');
const joined = (parts) => Buffer.from(parts.join(':')).toString('base64');

test('a value we encrypted can be read, and always has a tag of 16 bytes', () => {
  for (const data of [{ organizationId: 'own-org' }, { text: 'é'.repeat(500) }, {}]) {
    const value = encrypt(data);
    assert.equal(Buffer.from(partsOf(value)[1], 'base64').length, 16);
    assert.deepEqual(decrypt(value), data);
  }
});

test('a tag that is shorter, longer or changed is refused, in every version of Node', (t) => {
  const said = t.mock.method(console, 'error', () => {});
  const [iv, tag, text] = partsOf(encrypt({ organizationId: 'own-org' }));
  const bytes = Buffer.from(tag, 'base64');
  for (const length of [15, 14, 13, 12, 8, 4, 1, 17]) {
    const other = Buffer.concat([bytes, bytes]).subarray(0, length).toString('base64');
    assert.throws(() => decrypt(joined([iv, other, text])), /Failed to decrypt data/, String(length));
    assert.equal(said.mock.calls.at(-1).arguments[1].reason, 'encrypted_data_format', 'by our own check, before anything is decrypted');
  }
  const changed = Buffer.from(bytes);
  changed[0] ^= 1;
  assert.throws(() => decrypt(joined([iv, changed.toString('base64'), text])), /Failed to decrypt data/);
  assert.notEqual(said.mock.calls.at(-1).arguments[1].reason, 'encrypted_data_format');
});
