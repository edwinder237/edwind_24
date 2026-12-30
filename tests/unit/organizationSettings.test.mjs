// Run with: node --test tests/unit/organizationSettings.test.mjs
// The database and file storage are in-memory stand-ins: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ORGANIZATION_SETTINGS_SELECT,
  ownOrganizationId,
  replaceOwnOrganizationLogo,
  toOrganizationSettings,
  updateOwnOrganizationSettings
} from '../../src/lib/organization/organizationSettings.js';

const NOW = new Date('2026-12-30T12:00:00Z');
const STORAGE_BASE = 'https://files.example.test';

function organizationRow(overrides = {}) {
  return {
    id: 'org-own',
    title: 'Own organization',
    description: 'Before',
    info: { address: '1 Old Street', phone: '111', email: 'old@example.test', website: null, internalFlag: 'keep-me' },
    logo_url: null,
    notes: 'internal notes',
    workos_org_id: 'org_identity_1',
    status: 'active',
    createdBy: 'someone',
    ...overrides
  };
}

function setup() {
  const state = {
    organizations: [
      organizationRow(),
      organizationRow({ id: 'org-other', title: 'Other organization', workos_org_id: 'org_identity_2', logo_url: `${STORAGE_BASE}/organizations/org-other_1.png` })
    ],
    subOrganizations: [
      { id: 1, title: 'Own team', organizationId: 'org-own' },
      { id: 2, title: 'Other team', organizationId: 'org-other' }
    ],
    writes: [],
    stored: [],
    removed: []
  };

  // Applies a Prisma-style select to a row, so a test fails if code reads a field it did not ask for
  const pick = (row, select) => {
    if (!select) return { ...row };
    const picked = {};
    for (const [field, wanted] of Object.entries(select)) {
      if (field === 'sub_organizations') {
        picked.sub_organizations = state.subOrganizations
          .filter(sub => sub.organizationId === row.id)
          .map(sub => Object.fromEntries(Object.keys(wanted.select).map(key => [key, sub[key]])));
      } else if (wanted) {
        picked[field] = row[field];
      }
    }
    return picked;
  };

  const db = {
    organizations: {
      findUnique: async ({ where, select }) => {
        const row = state.organizations.find(candidate => candidate.id === where.id);
        return row ? pick(row, select) : null;
      },
      update: async ({ where, data, select }) => {
        const row = state.organizations.find(candidate => candidate.id === where.id);
        if (!row) throw new Error('row not found');
        state.writes.push({ table: 'organizations', id: where.id });
        for (const [key, value] of Object.entries(data)) {
          if (value !== undefined) row[key] = value;
        }
        return pick(row, select);
      }
    },
    sub_organizations: {
      updateMany: async ({ where, data }) => {
        const targets = state.subOrganizations.filter(sub => sub.organizationId === where.organizationId);
        state.writes.push({ table: 'sub_organizations', organizationId: where.organizationId });
        for (const sub of targets) Object.assign(sub, data);
        return { count: targets.length };
      }
    }
  };

  const storage = {
    publicUrlBase: STORAGE_BASE,
    put: async key => { state.stored.push(key); },
    remove: async key => { state.removed.push(key); }
  };

  const orgContext = { organizationId: 'org-own', userId: 'user-admin' };
  return { db, state, storage, orgContext };
}

const settingsBody = (overrides = {}) => ({
  organizationName: 'Renamed',
  subOrganizationName: 'Renamed team',
  description: 'After',
  address: '2 New Street',
  phone: '222',
  email: 'new@example.test',
  website: 'https://example.test',
  ...overrides
});

test('the signed-in organization is the one a request acts on', () => {
  const context = { organizationId: 'org-own' };
  assert.equal(ownOrganizationId(context, 'org-own'), 'org-own');
  assert.equal(ownOrganizationId(context, undefined), 'org-own');
  assert.equal(ownOrganizationId(context, null), 'org-own');
  assert.equal(ownOrganizationId(context, ''), 'org-own');
});

test('a request that names another organization is refused', () => {
  const context = { organizationId: 'org-own' };
  assert.equal(ownOrganizationId(context, 'org-other'), null);
  assert.equal(ownOrganizationId(context, 123), null);
  assert.equal(ownOrganizationId(context, { id: 'org-own' }), null);
  assert.equal(ownOrganizationId({}, 'org-own'), null);
  assert.equal(ownOrganizationId(undefined, 'org-own'), null);
});

test('settings for another organization are refused and nothing is written', async () => {
  const { db, state, orgContext } = setup();

  const answer = await updateOwnOrganizationSettings({
    db,
    orgContext,
    body: settingsBody({ organizationId: 'org-other' }),
    now: () => NOW
  });

  assert.deepEqual(answer, { status: 404, body: { error: 'Organization not found' } });
  assert.deepEqual(state.writes, []);
  assert.equal(state.organizations[1].title, 'Other organization');
  assert.equal(state.subOrganizations[1].title, 'Other team');
  assert.equal(state.organizations[0].title, 'Own organization');
});

test('settings for the signed-in organization are saved', async () => {
  const { db, state, orgContext } = setup();

  const answer = await updateOwnOrganizationSettings({
    db,
    orgContext,
    body: settingsBody({ organizationId: 'org-own' }),
    now: () => NOW
  });

  assert.equal(answer.status, 200);
  assert.equal(state.organizations[0].title, 'Renamed');
  assert.equal(state.organizations[0].description, 'After');
  assert.equal(state.organizations[0].updatedby, 'user-admin');
  assert.equal(state.organizations[0].info.address, '2 New Street');
  assert.equal(state.subOrganizations[0].title, 'Renamed team');
  // The other organization is untouched
  assert.equal(state.organizations[1].title, 'Other organization');
  assert.equal(state.subOrganizations[1].title, 'Other team');
  assert.ok(state.writes.every(write => (write.id || write.organizationId) === 'org-own'));
});

test('settings sent without an organization id go to the signed-in organization', async () => {
  const { db, state, orgContext } = setup();

  const answer = await updateOwnOrganizationSettings({ db, orgContext, body: settingsBody(), now: () => NOW });

  assert.equal(answer.status, 200);
  assert.equal(state.organizations[0].title, 'Renamed');
  assert.equal(state.organizations[1].title, 'Other organization');
});

test('other values stored in info are kept when settings are saved', async () => {
  const { db, state, orgContext } = setup();

  await updateOwnOrganizationSettings({ db, orgContext, body: settingsBody(), now: () => NOW });

  assert.equal(state.organizations[0].info.internalFlag, 'keep-me');
  assert.equal(state.organizations[0].info.phone, '222');
});

test('the answer carries named fields only', async () => {
  const { db, orgContext } = setup();

  const answer = await updateOwnOrganizationSettings({ db, orgContext, body: settingsBody(), now: () => NOW });
  const organization = answer.body.organization;

  assert.deepEqual(Object.keys(organization).sort(), ['description', 'id', 'info', 'logo_url', 'sub_organizations', 'title']);
  assert.deepEqual(Object.keys(organization.info).sort(), ['address', 'email', 'phone', 'website']);
  assert.deepEqual(organization.sub_organizations, [{ id: 1, title: 'Renamed team', organizationId: 'org-own' }]);
  const text = JSON.stringify(answer);
  for (const hidden of ['internal notes', 'org_identity_1', 'keep-me', 'createdBy', 'someone']) {
    assert.ok(!text.includes(hidden), `the answer must not carry ${hidden}`);
  }
});

test('an organization row is reduced to the named fields', () => {
  const reduced = toOrganizationSettings({
    ...organizationRow(),
    sub_organizations: [{ id: 1, title: 'Own team', organizationId: 'org-own', updatedby: 'someone' }]
  });

  assert.deepEqual(reduced, {
    id: 'org-own',
    title: 'Own organization',
    description: 'Before',
    logo_url: null,
    info: { address: '1 Old Street', phone: '111', email: 'old@example.test', website: null },
    sub_organizations: [{ id: 1, title: 'Own team', organizationId: 'org-own' }]
  });
  assert.equal(toOrganizationSettings(null), null);
  assert.deepEqual(toOrganizationSettings({ id: 'x', title: 'T', info: 'not an object' }).info, {
    address: null, phone: null, email: null, website: null
  });
});

test('the fields read from the database are the named ones', () => {
  assert.deepEqual(Object.keys(ORGANIZATION_SETTINGS_SELECT).sort(), ['description', 'id', 'info', 'logo_url', 'sub_organizations', 'title']);
});

test('a logo for another organization is refused: nothing is stored, removed or written', async () => {
  const { db, state, storage, orgContext } = setup();

  const answer = await replaceOwnOrganizationLogo({
    db, orgContext, requestedId: 'org-other', fileExtension: 'png', storage, now: () => NOW
  });

  assert.deepEqual(answer, { status: 404, body: { error: 'Organization not found' } });
  assert.deepEqual(state.stored, []);
  assert.deepEqual(state.removed, []);
  assert.deepEqual(state.writes, []);
  assert.equal(state.organizations[1].logo_url, `${STORAGE_BASE}/organizations/org-other_1.png`);
});

test('a logo is stored under the signed-in organization, whatever the request says', async () => {
  for (const requestedId of ['org-own', undefined]) {
    const { db, state, storage, orgContext } = setup();

    const answer = await replaceOwnOrganizationLogo({
      db, orgContext, requestedId, fileExtension: 'png', storage, now: () => NOW
    });

    const expectedKey = `organizations/org-own_${NOW.getTime()}.png`;
    assert.equal(answer.status, 200);
    assert.deepEqual(state.stored, [expectedKey]);
    assert.equal(answer.body.logoUrl, `${STORAGE_BASE}/${expectedKey}`);
    assert.equal(state.organizations[0].logo_url, `${STORAGE_BASE}/${expectedKey}`);
    assert.equal(state.organizations[1].logo_url, `${STORAGE_BASE}/organizations/org-other_1.png`);
    assert.deepEqual(Object.keys(answer.body.organization).sort(), ['description', 'id', 'info', 'logo_url', 'sub_organizations', 'title']);
  }
});

test('the previous logo of the signed-in organization is removed', async () => {
  const { db, state, storage, orgContext } = setup();
  state.organizations[0].logo_url = `${STORAGE_BASE}/organizations/org-own_1.png`;

  await replaceOwnOrganizationLogo({ db, orgContext, requestedId: 'org-own', fileExtension: 'webp', storage, now: () => NOW });

  assert.deepEqual(state.removed, ['organizations/org-own_1.png']);
});

test('a logo kept somewhere else is not removed, and a failed removal does not fail the upload', async () => {
  const elsewhere = setup();
  elsewhere.state.organizations[0].logo_url = 'https://another-host.example.test/logo.png';
  await replaceOwnOrganizationLogo({ ...elsewhere, requestedId: 'org-own', fileExtension: 'png', now: () => NOW });
  assert.deepEqual(elsewhere.state.removed, []);

  const failing = setup();
  failing.state.organizations[0].logo_url = `${STORAGE_BASE}/organizations/org-own_1.png`;
  failing.storage.remove = async () => { throw new Error('storage unavailable'); };
  const answer = await replaceOwnOrganizationLogo({ ...failing, requestedId: 'org-own', fileExtension: 'png', now: () => NOW });
  assert.equal(answer.status, 200);
});

test('the settings routes take the organization from the request context', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const read = path => readFileSync(`${root}${path}`, 'utf8');

  const update = read('src/pages/api/organization/update-organization.js');
  assert.match(update, /updateOwnOrganizationSettings\(/);
  assert.ok(!/prisma\.(organizations|sub_organizations)\./.test(update), 'the route must not write the tables itself');

  const logo = read('src/pages/api/organization/upload-logo.js');
  assert.match(logo, /replaceOwnOrganizationLogo\(/);
  assert.ok(!/prisma\.organizations\./.test(logo), 'the route must not write the table itself');
  assert.ok(!/organizations\/\$\{/.test(logo), 'the file name is built in organizationSettings.js');

  const get = read('src/pages/api/organization/get-organization.js');
  assert.match(get, /select: ORGANIZATION_SETTINGS_SELECT/);
  assert.ok(!/include:/.test(get), 'the route must name the fields it reads');
});
