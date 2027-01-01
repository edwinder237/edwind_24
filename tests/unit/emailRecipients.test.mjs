// Run with: node --test tests/unit/emailRecipients.test.mjs
// Two organizations in an in-memory stand-in for the database: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBatchEmailContext, selectedToolAccesses, senderDisplayName } from '../../src/lib/projects/emailRecipients.js';
import { findOwnParticipants, participantIdsFrom, shortText, MAX_PEOPLE_PER_REQUEST } from '../../src/lib/projects/ownProject.js';

const ORG_A = { organizationId: 'org-a', subOrganizationIds: [1] };

function setup() {
  const data = {
    // who is enrolled where: tests that name a project add to this
    enrolments: [
      { participantId: 'pa-1', projectId: 10, status: 'active' },
      { participantId: 'pa-1', projectId: 11, status: 'active' }
    ],
    participants: [
      { id: 'pa-1', email: 'ana@example.test', firstName: 'Ana', lastName: 'Diaz', sub_organization: 1, deletedAt: null,
        toolAccesses: [
          { tool: 'CRM', toolType: 'web', username: 'ana', accessCode: 'code-1', toolUrl: 'https://crm.example.test', toolDescription: null, isActive: true },
          { tool: 'Old', toolType: 'web', username: 'ana-old', accessCode: 'code-0', toolUrl: null, toolDescription: null, isActive: false }
        ] },
      { id: 'pa-2', email: 'deleted@example.test', firstName: 'Del', lastName: 'Eted', sub_organization: 1, deletedAt: new Date(), toolAccesses: [] },
      { id: 'pb-1', email: 'bo@example.test', firstName: 'Bo', lastName: 'Other', sub_organization: 9, deletedAt: null,
        toolAccesses: [{ tool: 'CRM', toolType: 'web', username: 'bo', accessCode: 'secret-of-b', isActive: true }] }
    ],
    projects: [
      { id: 10, title: 'A project', sub_organizationId: 1, project_instructors: [
        // planted: an instructor of another organization, marked as the main one and listed first
        { instructorType: 'main', instructor: { email: 'planted@example.test', firstName: 'Pla', lastName: 'Nted', sub_organizationId: 9 } },
        { instructorType: 'assistant', instructor: { email: 'second@example.test', firstName: 'Sec', lastName: 'Ond', sub_organizationId: 1 } },
        { instructorType: 'main', instructor: { email: 'main@example.test', firstName: 'Mai', lastName: 'N', sub_organizationId: 1 } }
      ] },
      { id: 11, title: 'A project without a main instructor', sub_organizationId: 1, project_instructors: [
        { instructorType: 'assistant', instructor: { email: 'first@example.test', firstName: 'Fir', lastName: 'St', sub_organizationId: 1 } },
        { instructorType: 'assistant', instructor: { email: 'later@example.test', firstName: 'La', lastName: 'Ter', sub_organizationId: 1 } }
      ] },
      { id: 90, title: 'B project', sub_organizationId: 9, project_instructors: [
        { instructorType: 'main', instructor: { email: 'b-main@example.test', firstName: 'B', lastName: 'Main' } }
      ] }
    ],
    organizations: [
      { id: 'org-a', title: 'Org "A" <a@evil.test>', logo_url: 'https://files.example.test/a.png' },
      { id: 'org-b', title: 'Org B', logo_url: 'https://files.example.test/b.png' }
    ]
  };
  const calls = [];
  const db = {
    participants: {
      findMany: async ({ where, select }) => {
        calls.push(['participants.findMany', where]);
        return data.participants
          .filter(p => where.id.in.includes(p.id) && where.sub_organization.in.includes(p.sub_organization) && p.deletedAt === where.deletedAt)
          .filter(p => !where.projects || (data.enrolments || []).some(e =>
            e.participantId === p.id && e.projectId === where.projects.some.projectId && e.status !== where.projects.some.status.not))
          .map(p => {
            const row = { id: p.id, email: p.email, firstName: p.firstName, lastName: p.lastName };
            if (select?.toolAccesses) {
              row.toolAccesses = p.toolAccesses.filter(a => a.isActive === select.toolAccesses.where.isActive);
            }
            return row;
          });
      }
    },
    projects: {
      findFirst: async ({ where, select }) => {
        const project = data.projects.find(p => p.id === where.id && where.sub_organizationId.in.includes(p.sub_organizationId));
        if (!project) return null;
        const own = select.project_instructors.where.instructor.sub_organizationId.in;
        return { ...project, project_instructors: project.project_instructors.filter(entry => own.includes(entry.instructor.sub_organizationId)) };
      }
    },
    organizations: {
      findUnique: async ({ where }) => {
        calls.push(['organizations.findUnique', where]);
        return data.organizations.find(o => o.id === where.id) || null;
      }
    }
  };
  db.$raw = db; // req.db has the unfiltered client as $raw: the organization itself is read there
  return { db, calls, data };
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
  const people = await findOwnParticipants({ db, orgContext: ORG_A, participantIds: ['pa-1', 'pa-2', 'pb-1'] });
  assert.deepEqual(people.map(p => p.id), ['pa-1']);
  assert.deepEqual(await findOwnParticipants({ db, orgContext: {}, participantIds: ['pa-1'] }), []);
  assert.deepEqual(await findOwnParticipants({ db, orgContext: ORG_A, participantIds: [] }), []);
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
  const { db, calls } = setup();
  const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']) } });
  assert.equal(context.organization.logoUrl, 'https://files.example.test/a.png');
  assert.deepEqual(calls.find(call => call[0] === 'organizations.findUnique')[1], { id: 'org-a' });
});

test('a project of the signed-in organization gives its title and its main instructor', async () => {
  const { db } = setup();
  const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']), projectId: 10, projectName: 'Typed name', instructorEmail: 'typed@attacker.test' } });
  assert.equal(context.project.id, 10);
  assert.equal(context.projectName, 'A project');
  assert.deepEqual(context.instructor, { email: 'main@example.test', name: 'Mai N' });

  const noMain = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: rows(['pa-1']), projectId: 11 } });
  assert.deepEqual(noMain.instructor, { email: 'first@example.test', name: 'Fir St' });
});

test('when a project is named, only people enrolled in it and not removed are recipients', async () => {
  const { db, data } = setup();
  data.participants.push(
    { id: 'pa-3', email: 'removed@example.test', firstName: 'Rem', lastName: 'Oved', sub_organization: 1, deletedAt: null, toolAccesses: [] },
    { id: 'pa-4', email: 'elsewhere@example.test', firstName: 'Else', lastName: 'Where', sub_organization: 1, deletedAt: null, toolAccesses: [] },
    { id: 'pa-5', email: 'nowhere@example.test', firstName: 'No', lastName: 'Where', sub_organization: 1, deletedAt: null, toolAccesses: [] }
  );
  data.enrolments = [
    { participantId: 'pa-1', projectId: 10, status: 'active' },
    { participantId: 'pa-3', projectId: 10, status: 'removed' },
    { participantId: 'pa-4', projectId: 11, status: 'active' },
    { participantId: 'pb-1', projectId: 10, status: 'active' } // another organization's person, enrolled here
  ];
  const everyone = rows(['pa-1', 'pa-3', 'pa-4', 'pa-5', 'pb-1']);

  const named = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants: everyone, projectId: 10 } });
  assert.deepEqual(named.people.map(person => person.email), ['ana@example.test']);
  assert.equal(named.requestedCount, 5);
  // the organization's own people who are not in the project are named, so they can be reported as skipped;
  // the other organization's person is not, and no address or stored detail comes with them
  assert.deepEqual(named.notInProject.map(person => `${person.firstName} ${person.lastName}`).sort(), ['Else Where', 'No Where', 'Rem Oved']);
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
  const { db, calls } = setup();
  for (const participants of [undefined, [], 'pa-1', [{ participant: { id: 'a b' } }]]) {
    const context = await loadBatchEmailContext({ db, orgContext: ORG_A, body: { participants } });
    assert.deepEqual(context.error, { status: 400, message: 'Nobody was chosen' });
  }
  assert.deepEqual(calls, []);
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
