// Run with: node --test tests/unit/emailRecipients.test.mjs
// Two organizations in an in-memory stand-in for the database, asked through req.db: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createSchemaDb, failingAt, useAsSharedClient } from '../helpers/schemaDb.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
let store;
useAsSharedClient(() => store);
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const { loadBatchEmailContext, selectedToolAccesses, senderDisplayName } = await import('../../src/lib/projects/emailRecipients.js');
const { findOwnParticipants, participantIdsFrom, shortText, MAX_PEOPLE_PER_REQUEST } = await import('../../src/lib/projects/ownProject.js');

const ORG_A = { organizationId: 'org-a', subOrganizationIds: [1] };

const person = (id, name, more) => ({ id, email: `${name.toLowerCase()}@example.test`, firstName: name, lastName: 'Example', sub_organization: 1, deletedAt: null, ...more });
const tool = (id, participantId, more) => ({ id, participantId, tool: 'CRM', toolType: 'web', username: participantId, accessCode: `code-${id}`, toolUrl: null, toolDescription: null, isActive: true, ...more });
const instructor = (id, name, more) => ({ id, email: `${name.toLowerCase()}@example.test`, firstName: name, lastName: 'Teacher', sub_organizationId: 1, ...more });
const at = (day) => new Date(Date.UTC(2026, 0, day));

function setup() {
  const real = createSchemaDb({
    participants: [
      person('pa-1', 'Ana'),
      person('pa-2', 'Deleted', { deletedAt: at(1) }),
      person('pa-3', 'Removed'),
      person('pa-4', 'Elsewhere'),
      person('pa-5', 'Nowhere'),
      person('pb-1', 'Bo', { sub_organization: 9 })
    ],
    toolAccesses: [tool(1, 'pa-1'), tool(2, 'pa-1', { tool: 'Old', isActive: false }), tool(3, 'pb-1', { accessCode: 'secret-of-b' })],
    projects: [
      { id: 10, title: 'A project', sub_organizationId: 1 },
      { id: 11, title: 'A project without a main instructor', sub_organizationId: 1 },
      { id: 90, title: 'B project', sub_organizationId: 9 }
    ],
    project_participants: [
      { id: 1, participantId: 'pa-1', projectId: 10, status: 'active' },
      { id: 2, participantId: 'pa-1', projectId: 11, status: 'active' },
      { id: 3, participantId: 'pa-3', projectId: 10, status: 'removed' },
      { id: 4, participantId: 'pa-4', projectId: 11, status: 'active' },
      { id: 5, participantId: 'pb-1', projectId: 10, status: 'active' } // another organization's person, enrolled here
    ],
    instructors: [
      instructor(50, 'Planted', { sub_organizationId: 9 }), instructor(51, 'Second'), instructor(52, 'Main'), instructor(53, 'First'), instructor(54, 'Later')
    ],
    project_instructors: [
      // planted: an instructor of another organization, marked as the main one and the first
      { id: 1, projectId: 10, instructorId: 50, instructorType: 'main', createdAt: at(1) },
      { id: 2, projectId: 10, instructorId: 51, instructorType: 'assistant', createdAt: at(2) },
      { id: 3, projectId: 10, instructorId: 52, instructorType: 'main', createdAt: at(3) },
      { id: 4, projectId: 11, instructorId: 53, instructorType: 'assistant', createdAt: at(1) },
      { id: 5, projectId: 11, instructorId: 54, instructorType: 'assistant', createdAt: at(2) }
    ],
    organizations: [
      { id: 'org-a', title: 'Org "A" <a@evil.test>', logo_url: 'https://files.example.test/a.png' },
      { id: 'org-b', title: 'Org B', logo_url: 'https://files.example.test/b.png' }
    ]
  });
  const counted = { calls: 0 };
  store = { db: failingAt(real.db, 0, null, counted) };
  return { db: createScopedDb(ORG_A), counted };
}

const rows = ids => ids.map((id, index) => ({ id: 100 + index, participant: { id, email: 'whatever@attacker.test', firstName: '<b>', toolAccesses: [{ tool: 'CRM', toolType: 'web', accessCode: 'made-up' }] } }));

test('participant ids are read from the rows the screens send', () => {
  assert.deepEqual(participantIdsFrom(rows(['pa-1', 'pb-1'])), ['pa-1', 'pb-1']);
  assert.deepEqual(participantIdsFrom(['pa-1', { id: 'pa-2' }, 'pa-1']), ['pa-1', 'pa-2']);
  assert.deepEqual(participantIdsFrom([7]), ['7']);
  for (const bad of [[], null, 'pa-1', [{}], [{ participant: {} }], ['a b'], ["x' OR 1=1"], [{ participant: { id: { $ne: null } } }], Array.from({ length: MAX_PEOPLE_PER_REQUEST + 1 }, (_, i) => `p-${i}`)]) {
    assert.equal(participantIdsFrom(bad), null);
  }
});

test('people of another organization and deleted people are left out', async () => {
  const { db } = setup();
  const people = await findOwnParticipants({ db, participantIds: ['pa-1', 'pa-2', 'pb-1'] });
  assert.deepEqual(people.map(p => p.id), ['pa-1']);
  assert.deepEqual(await findOwnParticipants({ db, participantIds: [] }), []);
});

test('addresses, names and credentials come from the records, not from the request', async () => {
  const { db } = setup();
  const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1', 'pb-1']) }, withToolAccesses: true });

  assert.equal(context.error, undefined);
  assert.equal(context.requestedCount, 2);
  assert.equal(context.people.length, 1);
  const [person] = context.people;
  assert.equal(person.email, 'ana@example.test');
  assert.equal(person.firstName, 'Ana');
  assert.deepEqual(person.toolAccesses.map(a => a.accessCode), ['code-1']);
  assert.equal(context.rowIdFor(person), 100);
  assert.ok(!JSON.stringify(context.people).includes('attacker.test'));
  assert.ok(!JSON.stringify(context.people).includes('made-up'));
  assert.ok(!JSON.stringify(context.people).includes('secret-of-b'));
});

test('the id a screen row carries is echoed back only when it is a positive whole number', async () => {
  const { db } = setup();
  const idFor = async rowId => {
    const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: [{ id: rowId, participant: { id: 'pa-1' } }] } });
    return context.rowIdFor(context.people[0]);
  };
  assert.equal(await idFor(42), 42);
  assert.equal(await idFor('42'), 42);
  for (const hostile of ['x>\r\nBcc: evil@evil.test', '<script>', { toString: () => 'x' }, ['1'], -3, 0, 1.5, null, undefined, '4 2']) {
    assert.equal(await idFor(hostile), 'pa-1', JSON.stringify(hostile));
  }
});

test('the organization shown is the signed-in one', async () => {
  const { db } = setup();
  const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']) } });
  assert.equal(context.organization.logoUrl, 'https://files.example.test/a.png');
});

test('a project of the signed-in organization gives its title and its main instructor', async () => {
  const { db } = setup();
  const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']), projectId: 10, projectName: 'Typed name', instructorEmail: 'typed@attacker.test' } });
  assert.equal(context.project.id, 10);
  assert.equal(context.projectName, 'A project');
  assert.deepEqual(context.instructor, { email: 'main@example.test', name: 'Main Teacher' });

  const noMain = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']), projectId: 11 } });
  assert.deepEqual(noMain.instructor, { email: 'first@example.test', name: 'First Teacher' });
});

test('when a project is named, only people enrolled in it and not removed are recipients', async () => {
  const { db } = setup();
  const everyone = rows(['pa-1', 'pa-3', 'pa-4', 'pa-5', 'pb-1']);

  const named = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: everyone, projectId: 10 } });
  assert.deepEqual(named.people.map(person => person.email), ['ana@example.test']);
  assert.equal(named.requestedCount, 5);
  // the organization's own people who are not in the project are named, so they can be reported as skipped;
  // the other organization's person is not, and no address or stored detail comes with them
  assert.deepEqual(named.notInProject.map(person => `${person.firstName} ${person.lastName}`).sort(), ['Elsewhere Example', 'Nowhere Example', 'Removed Example']);
  assert.ok(named.notInProject.every(person => Object.keys(person).sort().join() === 'email,firstName,id,lastName' || !('toolAccesses' in person)));
  assert.ok(!JSON.stringify(named.notInProject).includes('Bo'));

  // without a project named, the organization's own people are recipients as before
  const unnamed = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: everyone } });
  assert.deepEqual(unnamed.notInProject, []);
  assert.deepEqual(unnamed.people.map(person => person.email).sort(), ['ana@example.test', 'elsewhere@example.test', 'nowhere@example.test', 'removed@example.test']);
});

test('a project of another organization is refused', async () => {
  const { db } = setup();
  const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']), projectId: 90 } });
  assert.deepEqual(context.error, { status: 404, message: 'Project not found' });
  assert.equal(context.people, undefined);
});

test('without a project, the name is the sender\'s text and there is no reply address', async () => {
  const { db } = setup();
  const named = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']), projectName: '  My\nproject  ', instructorEmail: 'typed@attacker.test' } });
  assert.equal(named.projectName, 'My project');
  assert.equal(named.instructor, null);
  const unnamed = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']), projectName: { toString: () => 'x' } } });
  assert.equal(unnamed.projectName, 'Training Project');
});

test('a request with no usable participant list is refused', async () => {
  const { db, counted } = setup();
  for (const participants of [undefined, [], 'pa-1', [{ participant: { id: 'a b' } }]]) {
    const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants } });
    assert.deepEqual(context.error, { status: 400, message: 'Nobody was chosen' });
  }
  assert.equal(counted.calls, 0);
});

test('only the stored credentials that match the selection are sent', () => {
  const stored = [
    { tool: 'CRM', toolType: 'web', accessCode: 'code-1' },
    { tool: 'CRM', toolType: 'mobile', accessCode: 'code-2' },
    { tool: 'Mail', toolType: null, accessCode: 'code-3' }
  ];
  assert.deepEqual(selectedToolAccesses(stored, [{ tool: 'CRM', toolType: 'web', accessCode: 'from-request' }]).map(a => a.accessCode), ['code-1']);
  assert.deepEqual(selectedToolAccesses(stored, [{ tool: 'Mail' }]).map(a => a.accessCode), ['code-3']);
  // The dialog sends the placeholder "Tool" for a login stored without a type
  assert.deepEqual(selectedToolAccesses(stored, [{ tool: 'Mail', toolType: 'Tool' }]).map(a => a.accessCode), ['code-3']);
  assert.deepEqual(selectedToolAccesses([{ tool: 'Mail', toolType: '', accessCode: 'code-4' }], [{ tool: 'Mail', toolType: 'Tool' }]).map(a => a.accessCode), ['code-4']);
  // A stored type must still match
  assert.deepEqual(selectedToolAccesses(stored, [{ tool: 'CRM', toolType: 'Tool' }]), []);
  assert.deepEqual(selectedToolAccesses(stored, [{ tool: 'CRM' }]), []);
  // The same tool stored once with a type and once without: each is chosen only by its own kind of selection
  const both = [{ tool: 'CRM', toolType: 'web', accessCode: 'typed' }, { tool: 'CRM', toolType: null, accessCode: 'untyped' }];
  assert.deepEqual(selectedToolAccesses(both, [{ tool: 'CRM', toolType: 'web' }]).map(a => a.accessCode), ['typed']);
  assert.deepEqual(selectedToolAccesses(both, [{ tool: 'CRM', toolType: 'Tool' }]).map(a => a.accessCode), ['untyped']);
  assert.deepEqual(selectedToolAccesses(both, [{ tool: 'CRM' }]).map(a => a.accessCode), ['untyped']);
  assert.deepEqual(selectedToolAccesses(both, [{ tool: 'CRM', toolType: 'mobile' }]), []);
  assert.deepEqual(selectedToolAccesses(both, [{ tool: 'CRM', toolType: 'web' }, { tool: 'CRM', toolType: 'Tool' }]).map(a => a.accessCode), ['typed', 'untyped']);
  assert.deepEqual(selectedToolAccesses(stored, [{ tool: 'Nope', toolType: 'web' }, null, 'CRM', { tool: 5 }]), []);
  assert.deepEqual(selectedToolAccesses(stored, 'CRM'), []);
  assert.deepEqual(selectedToolAccesses(undefined, [{ tool: 'CRM' }]), []);
});

test('an organization name is made safe for a From line', () => {
  assert.equal(senderDisplayName('Org "A" <a@evil.test>'), 'Org A a@evil.test');
  assert.equal(senderDisplayName('Acme\r\nBcc: x@evil.test'), 'Acme Bcc x@evil.test');
  assert.equal(senderDisplayName('Ac\x00me\x1b Co\u0085'), 'Ac me Co');
  assert.equal(senderDisplayName('   '), null);
  assert.equal(senderDisplayName(null), null);
  assert.equal(senderDisplayName('x'.repeat(200)).length, 80);
});

test('short text is one line, trimmed and capped', () => {
  assert.equal(shortText('  a\r\nb\tc  '), 'a b c');
  assert.equal(shortText('a\x00b\x1b\x7fc\u0085d\u2028e'), 'a b c d e');
  assert.equal(shortText('x'.repeat(300)).length, 200);
  assert.equal(shortText('x'.repeat(300), 10).length, 10);
  for (const bad of ['', '   ', null, undefined, 5, {}, ['a']]) assert.equal(shortText(bad), null);
});
