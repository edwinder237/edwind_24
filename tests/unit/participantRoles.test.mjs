// Run with: node --test tests/unit/participantRoles.test.mjs
// Adding people to a project, one at a time or from a file: a role that the project does not have is never
// dropped without a word, and the result of an import says what was really saved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { callRoute } from '../helpers/stubDb.mjs';
import { PEOPLE_PER_REQUEST } from '../../src/lib/participants/peoplePerRequest.js';
import { importInParts } from '../../src/store/commands/importInParts.js';
import { createSchemaDb, stepsOfTransactions, useAsSharedClient } from '../helpers/schemaDb.mjs';

process.env.STRIPE_SECRET_KEY ||= 'sk_test_placeholder'; // read when the subscription service loads; nothing is sent
register('../helpers/routeLoader.mjs', import.meta.url);

let store;
useAsSharedClient(() => store);
const { invalidateSubscriptionCache } = await import('../../src/lib/features/subscriptionService.js');

const LEARNER = 21;
const SWITCHED_OFF = 22;
const ELSEWHERE = 23;
const orgContext = { organizationId: 'org-a', subOrganizationIds: [1, 2], isAdmin: true, permissions: [] };
const role = (id, title, sub_organizationId = 1, isActive = true) => ({ id, title, sub_organizationId, isActive });

function start() {
  invalidateSubscriptionCache('org-a');
  store = createSchemaDb({
    projects: [{ id: 10, title: 'Project A', sub_organizationId: 1, trainingRecipientId: 7 }],
    training_recipients: [{ id: 7, name: 'Recipient A', sub_organizationId: 1 }],
    sub_organization_participant_role: [role(LEARNER, 'Learner'), role(SWITCHED_OFF, 'Old role', 1, false), role(ELSEWHERE, 'Other role', 2)],
    participants: [{ id: 'known', firstName: 'Known', lastName: 'Person', email: 'known@example.test', sub_organization: 1, roleId: LEARNER }],
    project_participants: [],
    toolAccesses: []
  });
}
const person = (name, roleId, more) => ({ firstName: name, lastName: 'Person', email: `${name}@example.test`, roleId, ...more });
const saved = (name) => store.tables.participants.find(({ email }) => email === `${name}@example.test`);

async function addOne(roleId, name = 'new') {
  start();
  const route = (await import('../../src/pages/api/projects/db-create-project_participant.js')).default;
  return callRoute(route, 'POST', { body: { projectId: 10, newParticipant: { participant: person(name, roleId), group: '' } }, orgContext });
}

async function importPeople(participants, prepare = () => {}) {
  start();
  prepare();
  const route = (await import('../../src/pages/api/participants/import-csv.js')).default;
  const { statusCode, body } = await callRoute(route, 'POST', { body: { projectId: 10, participants }, orgContext });
  assert.equal(statusCode, 200);
  return body.data;
}

/** The database refuses every list with such a row in it, as a whole */
function refuseMany(table, isRefused, error) {
  const { createMany } = store.db[table];
  store.db[table].createMany = async (args) => { if (args.data.some(isRefused)) throw error; return createMany(args); };
}

test('one person, with a role of the project: saved with it', async () => {
  for (const roleId of [LEARNER, String(LEARNER)]) {
    assert.equal((await addOne(roleId)).statusCode, 200);
    assert.equal(saved('new').roleId, LEARNER);
  }
});

test('one person, with a role that the project can not use: refused with a sentence, and nothing is saved', async () => {
  for (const [roleId, says] of [...[ELSEWHERE, SWITCHED_OFF, 999].map((id) => [id, "This role is not one of this project's roles. Choose another one."]), ['x', "The role's number isn't a number"]]) {
    const { statusCode, body } = await addOne(roleId);
    assert.equal(statusCode, 400, String(roleId));
    assert.equal(body.error, says);
    assert.equal(saved('new'), undefined);
    assert.deepEqual(store.tables.project_participants, []);
  }
});

test('one person, without a role, or who is already known: added as before', async () => {
  assert.equal((await addOne(undefined)).statusCode, 200);
  assert.equal(saved('new').roleId ?? null, null);
  assert.equal((await addOne(ELSEWHERE, 'known')).statusCode, 200);
  assert.equal(saved('known').roleId, LEARNER);
});

test('an import: a role by its title or its number is given', async () => {
  const { withoutRole, errors } = await importPeople([person('ann', ' learner '), person('bob', String(LEARNER)), person('cat', LEARNER)]);
  assert.deepEqual(['ann', 'bob', 'cat'].map((name) => saved(name).roleId), [LEARNER, LEARNER, LEARNER]);
  assert.deepEqual([withoutRole, errors], [[], []]);
});

test('an import: who has a role that was not found is imported, and the answer says who and which role', async () => {
  const roles = { ann: 'Trainer', bob: 'Old role', cat: 'Other role', dan: String(ELSEWHERE), eve: `${LEARNER}st year` };
  const { withoutRole, errors, summary } = await importPeople(Object.entries(roles).map(([name, roleId]) => person(name, roleId)));
  assert.deepEqual(withoutRole, Object.entries(roles).map(([name, roleId]) => ({
    email: `${name}@example.test`, error: `Imported without a role: this project has no role "${roleId}".`
  })));
  assert.deepEqual(Object.keys(roles).map((name) => saved(name).roleId), [null, null, null, null, null]);
  assert.deepEqual([errors, summary.successful], [[], 5]);
});

test('an import: nothing is said for an empty role column, or for a person who is already known', async () => {
  const { withoutRole } = await importPeople([person('ann', 'participant'), person('bob', undefined), person('known', 'Trainer')]);
  assert.deepEqual(withoutRole, []);
  assert.equal(saved('known').roleId, LEARNER);
});

test('an import: everybody is saved together, and a refused row undoes nobody else', async () => {
  let steps;
  const { imported, errors, withoutRole, summary } = await importPeople([person('ann'), person('bob', 'Trainer'), person('cat')], () => {
    refuseMany('participants', ({ firstName }) => firstName === 'bob', Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
    steps = stepsOfTransactions(store.db);
  });
  assert.equal(steps.length, 5, 'all three; ann and bob, ann, bob; cat');
  assert.deepEqual(imported.map(({ firstName }) => firstName), ['ann', 'cat']);
  assert.deepEqual(errors.map(({ email }) => email), ['bob@example.test']);
  assert.deepEqual(withoutRole, []); // who was not imported has no role to talk about
  assert.deepEqual([summary.total, summary.successful, summary.failed], [3, 2, 1]);
  assert.deepEqual([!!saved('ann'), !!saved('bob'), !!saved('cat')], [true, false, true]);
});

/** How the real client fails, as tried with PostgreSQL 16 */
const known = (code) => Object.assign(new Error('Known'), { name: 'PrismaClientKnownRequestError', code });
const postgres = (code) => Object.assign(new Error(`Error occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "${code}", message: "m", severity: "ERROR" }), transient: false })`), { name: 'PrismaClientUnknownRequestError' });
const NOT_IMPORTED = 'This person could not be imported. Check the row and try again.';
const STOPPED = 'The import had to stop before this person was saved. Nothing is wrong with the row: import the same file again, nobody is added twice.';

test('an import: when a row can be the reason the others are tried again, and otherwise nobody', async (t) => {
  const logged = [];
  t.mock.method(console, 'error', (...line) => { logged.push(line); });
  const file = ['ann', 'bob', 'cat', 'dan'].map((name) => person(name));
  const run = async (error, says) => {
    let steps;
    logged.length = 0;
    const { imported, errors } = await importPeople(file, () => {
      refuseMany('participants', ({ firstName }) => firstName === 'bob', error);
      steps = stepsOfTransactions(store.db);
    });
    assert.ok(errors.every((one) => one.error === says));
    assert.deepEqual(['ann', 'bob', 'cat', 'dan'].filter((name) => saved(name)), imported.map(({ firstName }) => firstName));
    return [imported.length, errors.length, steps.length, logged.length];
  };
  for (const error of [known('P2000'), known('P2003'), known('P2034'), postgres('54000'), postgres('22021'), postgres('40P01')]) {
    assert.deepEqual(await run(error, NOT_IMPORTED), [3, 1, 5, 1], error.code ?? error.message);
  }
  const away = Object.assign(new Error("Can't reach database server"), { name: 'PrismaClientInitializationError' });
  for (const error of [known('P1001'), known('P1017'), known('P2024'), known('P2028'), known('P2037'), known('P2021'), postgres('57014'), postgres('53300'), away, new TypeError('code: "22000"')]) {
    assert.deepEqual(await run(error, STOPPED), [0, 4, 1, 1], error.code ?? error.message);
  }
});

test('an import: a role that is deleted at that moment stops only who should get it', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { imported, errors } = await importPeople([person('ann', 'Learner'), person('bob', 'Guest'), person('cat')], () => {
    const roles = store.tables.sub_organization_participant_role;
    roles.push(role(24, 'Guest'));
    const { findMany } = store.db.sub_organization_participant_role;
    store.db.sub_organization_participant_role.findMany = async (args) => { const found = await findMany(args); roles.pop(); return found; };
  });
  assert.deepEqual([imported.map(({ firstName }) => firstName), errors], [['ann', 'cat'], [{ email: 'bob@example.test', error: NOT_IMPORTED }]]);
});

test('an import: when the database goes away in between, who is saved stays saved and the answer says who isn\'t', async (t) => {
  t.mock.method(console, 'error', () => {});
  let steps;
  const { imported, errors, summary } = await importPeople(['ann', 'bob', 'cat', 'dan'].map((name) => person(name)), () => {
    const { createMany } = store.db.participants;
    store.db.participants.createMany = async (args) => {
      const names = args.data.map(({ firstName }) => firstName);
      if (names.length === 4) throw known('P2000');
      if (names.includes('cat')) throw known('P1017');
      return createMany(args);
    };
    steps = stepsOfTransactions(store.db);
  });
  assert.deepEqual([imported.map(({ firstName }) => firstName), errors.map(({ email, error }) => [email, error]), steps.length], [['ann', 'bob'], [['cat@example.test', STOPPED], ['dan@example.test', STOPPED]], 3]);
  assert.deepEqual([summary.successful, summary.failed, !!saved('bob'), !!saved('cat')], [2, 2, true, false]);
});

test('an import: a database that is silent holds the answer until the time is up, and nothing more is tried', async () => {
  const { MOST_TIME, importPeople: save } = await import('../../src/lib/participants/importPeople.js');
  const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
  assert.ok(MOST_TIME <= 12_000, 'the host ends a request after 15 seconds');
  const rows = ['ann', 'bob', 'cat'].map((name) => ({ person: person(name) }));
  for (const [silent, tries] of [['findMany', 0], ['createMany', 1]]) {
    start();
    const limits = [];
    const begin = store.db.$transaction;
    store.db.$transaction = (work, options) => { limits.push(options); return begin(work, options); };
    store.db.participants[silent] = () => new Promise(() => {});
    const from = Date.now();
    const outcomes = await save(createScopedDb(orgContext), { project: { id: 10, sub_organizationId: 1, trainingRecipientId: 7 }, roleFor: () => null, rows, here: new Map(), until: from + 200 });
    const took = Date.now() - from;
    assert.ok(took >= 190 && took < 1500, `${took}`);
    assert.deepEqual(rows.map((row) => outcomes.get(row).error.name), ['ImportTimeIsUp', 'ImportTimeIsUp', 'ImportTimeIsUp'], silent);
    assert.equal(limits.length, tries);
    // A transaction that goes on after the answer must not save anybody: its own time is up by then
    for (const { maxWait, timeout } of limits) assert.ok(maxWait > 0 && timeout > 0 && maxWait + timeout <= 201, `${maxWait} ${timeout}`);
  }
  start();
  const late = await save(createScopedDb(orgContext), { project: { id: 10, sub_organizationId: 1, trainingRecipientId: 7 }, roleFor: () => null, rows: rows.slice(0, 1), here: new Map(), until: Date.now() - 1 });
  assert.deepEqual([late.get(rows[0]).error.name, store.tables.participants.length], ['ImportTimeIsUp', 1]);
});

test('an import: there is an answer after ten seconds, whatever the database does', async (t) => {
  t.mock.method(console, 'error', () => {});
  const route = (await import('../../src/pages/api/participants/import-csv.js')).default;
  const settle = async () => { for (let i = 0; i < 200; i += 1) await new Promise(setImmediate); };
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  start();
  store.db.participants.createMany = () => new Promise(() => {});
  let answer;
  callRoute(route, 'POST', { body: { projectId: 10, participants: [person('ann'), person('bob')] }, orgContext }).then((given) => { answer = given; });
  await settle();
  t.mock.timers.tick(9_900);
  await settle();
  assert.equal(answer, undefined);
  t.mock.timers.tick(100);
  await settle();
  assert.deepEqual([answer.statusCode, answer.body.data.errors.map(({ error }) => error)], [200, [STOPPED, STOPPED]]);
});

test('an import: the questions to the database don\'t become more with the people', async () => {
  const asked = async (file, prepare = () => {}) => {
    let count = 0;
    const answer = await importPeople(file, () => {
      prepare();
      for (const table of Object.keys(store.tables)) {
        for (const [name, ask] of Object.entries(store.db[table])) if (typeof ask === 'function') store.db[table][name] = (...args) => { count += 1; return ask(...args); };
      }
    });
    return [count, answer.summary.successful, answer.summary.failed];
  };
  const login = (name) => ({ toolAccess: { tool: 'T', username: name, accessCode: 'c' } });
  const file = (length) => Array.from({ length }, (_, index) => person(`q${index}`, 'Learner', { ...login(`q${index}`), externalId: `X-${index}`, tag: 'A' }));
  const [few] = await asked(file(2));
  assert.ok(few < 30, `${few}`);
  assert.deepEqual(await asked(file(50)), [few, 50, 0]);
  // Who can't be saved with the others is known before, and the others aren't tried again
  const clash = (at) => file(50).map((one, index) => (index === at ? { ...one, externalId: 'X-0' } : one));
  const [oneMore, ...saves] = await asked(clash(20));
  assert.deepEqual(saves, [49, 1]);
  assert.ok(oneMore < few + 10, `${oneMore} instead of ${few}`);
  const isTaken = () => { Object.assign(store.tables.participants[0], { externalId: 'X-20', trainingRecipientId: 7 }); };
  assert.deepEqual(await asked(file(50), isTaken), [oneMore, 49, 1]);
  const isDeleted = () => { Object.assign(store.tables.participants[0], { email: 'q20@example.test', deletedAt: new Date() }); };
  assert.deepEqual(await asked(file(50), isDeleted), [oneMore, 49, 1]);
  const [twice] = await asked([...file(49), person('q0')]);
  assert.ok(twice < few + 10, `${twice} with one of them twice`);
  // All of them are here already, with the external ID that the file has
  const areHere = () => { store.tables.participants.push(...file(50).map(({ toolAccess, roleId, ...one }, index) => ({ ...one, id: `here-${index}`, sub_organization: 1, trainingRecipientId: 7, roleId: LEARNER }))); };
  const [again, ...kept] = await asked(file(50), areHere);
  assert.deepEqual([kept, again <= few], [[50, 0], true], `${again}`);
});

test('an import of the same file again adds nobody twice', async () => {
  const file = [person('ann', 'Learner', { toolAccess: { tool: 'T', username: 'ann', accessCode: 'c' } }), person('bob', 'Learner')];
  await importPeople(file);
  const count = () => ['participants', 'project_participants', 'toolAccesses'].map((table) => store.tables[table].length);
  const before = count();
  const route = (await import('../../src/pages/api/participants/import-csv.js')).default;
  const { body } = await callRoute(route, 'POST', { body: { projectId: 10, participants: file }, orgContext });
  assert.deepEqual([count(), before], [[3, 2, 1], [3, 2, 1]]);
  assert.deepEqual([body.data.summary.newParticipants, body.data.summary.existingParticipants, body.data.alreadyHere], [0, 2, []]);
});

test('somebody who is here already stays as they are, and the import says what it did not take from the file', async () => {
  const columns = { middleName: 'M', derpartement: 'Sales', externalId: 'X-1', notes: 'A note' };
  await importPeople([person('ann', 'Learner', columns), person('bob', 'Learner')]);
  const before = structuredClone(store.tables.participants);
  const again = async (...file) => {
    const route = (await import('../../src/pages/api/participants/import-csv.js')).default;
    const { statusCode, body } = await callRoute(route, 'POST', { body: { projectId: 10, participants: file }, orgContext });
    assert.deepEqual([statusCode, body.data.errors, body.data.withoutRole], [200, [], []]);
    return body.data.alreadyHere;
  };
  const says = (...what) => `Was here already, and stays as they are. Not taken from the file: ${what.join(', ')}.`;
  // What the file leaves out, and what the window fills in itself, is nothing to say
  const empty = { middleName: '', notes: '', tag: '', roleId: 'participant', participantType: 'instructor', participantStatus: 'archived' };
  assert.deepEqual(await again(person('ann', 'Learner', empty), person('bob', 'Learner', { notes: 'New' })), [{ email: 'bob@example.test', error: says('note') }]);
  const other = { firstName: 'Anne', lastName: 'Other', middleName: 'N', derpartement: 'Service', externalId: 'X-2', notes: 'Another' };
  assert.deepEqual(await again(person('ann', 'No such role', other)), [{ email: 'ann@example.test', error: says('first name', 'last name', 'middle name', 'department', 'external ID', 'note', 'role') }]);
  assert.deepEqual(store.tables.participants, before);
});

const withLogins = (...names) => names.map((name) => person(name, 'Learner', { toolAccess: { tool: 'T', username: `login of ${name}`, accessCode: 'c' } }));
const loginsByPerson = () => store.tables.toolAccesses.map(({ participantId, username }) => [store.tables.participants.find(({ id }) => id === participantId)?.firstName, username]);

test('an import: everybody gets their own tool login, and is in the project for its client', async () => {
  const names = ['ann', 'known', 'bob', 'cat'];
  await importPeople(withLogins(...names), () => enrol('known', 'removed'));
  assert.deepEqual(loginsByPerson(), [['ann', 'login of ann'], ['Known', 'login of known'], ['bob', 'login of bob'], ['cat', 'login of cat']]);
  assert.deepEqual(store.tables.project_participants.map(({ trainingRecipientId, status }) => [trainingRecipientId, status]), names.map(() => [7, 'active']));
});

test('an import saves in the organization\'s own projects only, whatever it is asked', async () => {
  const { importPeople: save } = await import('../../src/lib/participants/importPeople.js');
  const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
  const own = { id: 10, sub_organizationId: 1, trainingRecipientId: 7 };
  for (const wrong of [{ id: 90 }, { sub_organizationId: 9 }, { trainingRecipientId: 97 }]) {
    start();
    store.tables.projects.push({ id: 90, title: 'Foreign', sub_organizationId: 9, trainingRecipientId: 97 });
    store.tables.training_recipients.push({ id: 97, name: 'Foreign', sub_organizationId: 9 });
    const before = structuredClone(store.tables);
    const rows = [{ person: person('ann') }];
    const outcomes = await save(createScopedDb(orgContext), { project: { ...own, ...wrong }, roleFor: () => null, rows, here: new Map(), until: Date.now() + 5000 });
    assert.ok(outcomes.get(rows[0]).error, JSON.stringify(wrong));
    assert.deepEqual(store.tables, before);
  }
});

test('the same file twice at the same moment: nobody and no tool login is saved twice', async () => {
  const route = (await import('../../src/pages/api/participants/import-csv.js')).default;
  const file = withLogins('ann', 'known', 'bob');
  for (const projects of [[10, 10], [10, 11]]) { // also in two projects, for they have the same people
    start();
    store.tables.projects.push({ id: 11, title: 'Project B', sub_organizationId: 1, trainingRecipientId: 7 });
    const answers = await Promise.all(projects.map((projectId) => callRoute(route, 'POST', { body: { projectId, participants: file }, orgContext })));
    assert.deepEqual(answers.map(({ statusCode, body }) => [statusCode, body.data.errors]), [[200, []], [200, []]]);
    assert.deepEqual(loginsByPerson(), [['ann', 'login of ann'], ['Known', 'login of known'], ['bob', 'login of bob']]);
    assert.equal(store.tables.participants.length, 3);
    assert.equal(store.tables.project_participants.length, new Set(projects).size * 3);
  }
});

test('an import that waits for another one ends in time, and imports into other sub-organizations don\'t wait', async () => {
  const { importPeople: save } = await import('../../src/lib/participants/importPeople.js');
  const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
  start();
  store.tables.projects.push({ id: 20, title: 'Elsewhere', sub_organizationId: 2, trainingRecipientId: 8 });
  store.tables.training_recipients.push({ id: 8, name: 'Recipient B', sub_organizationId: 2 });
  const importInto = async (project, until) => {
    const rows = [{ person: person('ann') }];
    return (await save(createScopedDb(orgContext), { project, roleFor: () => null, rows, here: new Map(), until: Date.now() + until })).get(rows[0]);
  };
  const first = { id: 10, sub_organizationId: 1, trainingRecipientId: 7 };
  // One that hangs while it has the lock
  const { createMany } = store.db.participants;
  let goOn;
  store.db.participants.createMany = async (args) => { await new Promise((resolve) => { goOn = resolve; }); return createMany(args); };
  const hanging = importInto(first, 5000);
  while (!goOn) await new Promise(setImmediate);
  store.db.participants.createMany = createMany;
  // Who waits keeps no connection meanwhile: most of the time only the transaction of the one that hangs is open
  let open = 0;
  let tries = 0;
  const begin = store.db.$transaction;
  store.db.$transaction = (work, options) => { open += 1; tries += 1; return begin(work, options).finally(() => { open -= 1; }); };
  const waiting = importInto(first, 600);
  const seen = [];
  for (let look = 0; look < 20; look += 1) { await new Promise((resolve) => { setTimeout(resolve, 20); }); seen.push(open); }
  assert.ok(seen.filter((count) => count === 0).length >= 15, `${seen}`);
  const { error, isStopped } = await waiting;
  assert.deepEqual([error.name, isStopped], ['ImportTimeIsUp', true], 'it waited, and its time is up');
  assert.ok(tries >= 2 && tries <= 7, `asked ${tries} times in 600 ms`);
  store.db.$transaction = begin;
  assert.equal((await importInto({ id: 20, sub_organizationId: 2, trainingRecipientId: 8 }, 2000)).isNew, true);
  goOn();
  assert.equal((await hanging).isNew, true);
  assert.equal((await importInto(first, 2000)).isNew, false, 'the lock ended');
});

test('an import: an address that is saved with capitals is the same person, and it is never a guess', async () => {
  const at = (id, email, more) => ({ id, firstName: id, lastName: 'Person', email, sub_organization: 1, roleId: LEARNER, ...more });
  const sees = async (people, sent = 'sam@example.test') => {
    const { imported, errors } = await importPeople([{ ...person('sam', 'Learner', { tag: 'A' }), email: sent }], () => store.tables.participants.push(...people));
    assert.deepEqual(errors, []);
    return [imported[0].status, imported[0].id, store.tables.participants.length - people.length];
  };
  assert.deepEqual(await sees([at('one', 'Sam@Example.test')]), ['existing', 'one', 1]);
  assert.deepEqual([store.tables.participants[1].email, store.tables.participants[1].tag], ['Sam@Example.test', 'A'], 'the address stays as it is');
  assert.deepEqual(await sees([at('one', 'Sam@Example.test')], 'SAM@example.TEST'), ['existing', 'one', 1]);
  // Two who differ in capitals only: the one who has it exactly, and otherwise neither, as before
  assert.deepEqual(await sees([at('one', 'Sam@Example.test'), at('two', 'sam@example.test')]), ['existing', 'two', 1]);
  const [status, , count] = await sees([at('one', 'Sam@Example.test'), at('two', 'SAM@example.test')]);
  assert.deepEqual([status, count], ['created', 2]);
  // Somebody else: a letter that only looks like one, another sub-organization, a deleted person
  const [alike] = await sees([at('one', '\u212Aim@example.test')], 'kim@example.test'); // the sign for kelvin
  assert.equal(alike, 'created');
  for (const other of [at('one', '\u017Fam@example.test'), at('one', 'Sam@Example.test', { sub_organization: 2 }), at('one', 'Sam@Example.test', { deletedAt: new Date() })]) {
    assert.equal((await sees([other]))[0], 'created', JSON.stringify(other));
  }
});

test('one person, by hand: found in any capitals, and the window\'s check says the same as the saving', async () => {
  const [add, check] = await Promise.all(['projects/db-create-project_participant', 'participants/check-training-recipient'].map(async (name) => (await import(`../../src/pages/api/${name}.js`)).default));
  const at = (id, email, more) => ({ id, firstName: id, lastName: 'Person', email, sub_organization: 1, roleId: LEARNER, trainingRecipientId: 7, ...more });
  const CASES = [
    ['one', [at('one', 'Sam@Example.test')]],
    ['two', [at('one', 'Sam@Example.test'), at('two', 'sam@example.test')]],
    [null, [at('one', 'Sam@Example.test'), at('two', 'SAM@example.test')]],
    [null, [at('one', 'Sam@Example.test', { sub_organization: 2 })]],
    [null, [at('one', 'sam@example.test', { sub_organization: 2 })]],
    [null, [at('one', '\u017Fam@example.test')]]
  ];
  for (const typed of ['sam@example.test', ' SAM@Example.Test ']) for (const [expected, people] of CASES) {
    start();
    // Each has a client of their own, so that the answer of the check tells who it found
    store.tables.participants.push(...people.map((one, index) => ({ ...one, trainingRecipientId: 70 + index })));
    store.tables.training_recipients.push(...people.map((_, index) => ({ id: 70 + index, name: `Client of ${people[index].id}`, sub_organizationId: 1 })));
    const before = structuredClone(store.tables.participants);
    const asked = await callRoute(check, 'POST', { body: { projectId: 10, email: typed }, orgContext });
    assert.deepEqual([asked.statusCode, asked.body.participant?.training_recipient.name ?? null], [200, expected && `Client of ${expected}`], JSON.stringify(people));
    assert.deepEqual(Object.keys(asked.body.participant ?? { trainingRecipientId: 0, training_recipient: 0 }), ['trainingRecipientId', 'training_recipient']);
    const { statusCode, body } = await callRoute(add, 'POST', { body: { projectId: 10, newParticipant: { participant: { ...person('new', LEARNER), email: typed }, group: '' } }, orgContext });
    assert.equal(statusCode, 200);
    assert.equal(before.some(({ id }) => id === body.participant.id) ? body.participant.id : null, expected);
    assert.equal(store.tables.participants.length, before.length + (expected ? 0 : 1));
    if (expected) assert.deepEqual(store.tables.participants, before, 'they stay as they are');
  }
  // In the project already, with capitals: not a second time
  start();
  store.tables.participants.push(at('one', 'Sam@Example.test'));
  enrol('one');
  const again = await callRoute(add, 'POST', { body: { projectId: 10, newParticipant: { participant: { ...person('new', LEARNER), email: 'sam@example.test' }, group: '' } }, orgContext });
  assert.deepEqual([again.statusCode, store.tables.participants.length, store.tables.project_participants.length], [409, 2, 1]);
});

test('an import: who is here with capitals takes no new place in the plan, and gets a tool login once', async () => {
  const file = [{ ...withLogins('sam')[0], email: 'sam@example.test' }];
  const { imported, errors } = await importPeople(file, () => {
    withRoomFor(1);
    store.tables.participants.push({ id: 'one', firstName: 'Sam', lastName: 'Person', email: 'Sam@Example.test', sub_organization: 1, roleId: LEARNER });
    store.tables.toolAccesses.push({ id: 1, participantId: 'one', tool: 'T', username: 'login of sam', accessCode: 'c' });
    enrol('one');
  });
  assert.deepEqual([imported.map(({ id }) => id), errors, store.tables.toolAccesses.length], [['one'], [], 1]);
});

// The plan's limit counts people who are in a project, each once

/** A plan with room for this many people. `store` has nobody in a project until `prepare` */
const withRoomFor = (maxParticipants) => {
  store.tables.sub_organizations = [1, 2].map((id) => ({ id, organizationId: 'org-a' }));
  store.tables.subscriptions = [{ id: 'sub-a', organizationId: 'org-a', planId: 'essential', status: 'active', customLimits: { maxParticipants } }];
};
const enrol = (participantId, status = 'active', projectId = 10) => store.tables.project_participants.push({ id: store.tables.project_participants.length + 1, projectId, participantId, status });
async function answerFor(participants, prepare) {
  start();
  prepare();
  const route = (await import('../../src/pages/api/participants/import-csv.js')).default;
  return callRoute(route, 'POST', { body: { projectId: 10, participants }, orgContext });
}

test('an import that the plan has no room for: nobody is saved, and it says how many places there are', async () => {
  for (const [room, text] of [[3, 'room for 2 more people'], [2, 'room for 1 more person'], [1, 'room for 0 more people'], [0, 'room for 0 more people']]) {
    const { statusCode, body } = await answerFor(['ann', 'bob', 'cat'].map((name) => person(name)), () => { withRoomFor(room); enrol('known'); });
    assert.deepEqual([statusCode, body.message], [403, `Your plan has ${text}, and this list needs 3. None of these 3 were imported.`]);
    assert.deepEqual([body.error, body.resource, body.upgradeUrl], ['Resource limit exceeded', 'participants', '/upgrade'], 'the rest is the answer of the other ways to add people');
    assert.deepEqual(['participants', 'project_participants'].map((table) => store.tables[table].length), [1, 1]);
  }
  assert.match((await answerFor([person('ann')], () => withRoomFor(0))).body.message, /needs 1\. This person was not imported\.$/);
  const { statusCode, body } = await answerFor(['ann', 'bob', 'cat'].map((name) => person(name)), () => { withRoomFor(4); enrol('known'); });
  assert.deepEqual([statusCode, body.data.summary.successful], [200, 3]);
});

test('an import: only who takes a new place counts for the plan', async () => {
  const known = { ...person('KNOWN '), email: ' Known@Example.test ' };
  const all = { ...person('known') };
  for (const [name, list, prepare, status] of [
    ['in a project already, whatever the spelling', [known], () => enrol('known', 'active', 11), 200],
    ['taken out of a project: still counted, so no new place', [all], () => enrol('known', 'removed'), 200],
    ['known, but in no project yet', [all], () => {}, 403],
    ['somebody else with this address, elsewhere', [person('known')], () => { store.tables.participants[0].sub_organization = 2; enrol('known', 'active', 11); }, 403],
  ]) {
    const { statusCode } = await answerFor(list, () => { withRoomFor(0); store.tables.projects.push({ ...store.tables.projects[0], id: 11 }); prepare(); });
    assert.equal(statusCode, status, name);
  }
  const twice = await answerFor([person('ann'), person('ann')], () => withRoomFor(1));
  assert.deepEqual([twice.statusCode, saved('ann') !== undefined], [200, true], 'the same person twice in the file');
});

test('one person: who is in no project yet takes a place, on record or not', async () => {
  const route = (await import('../../src/pages/api/projects/db-create-project_participant.js')).default;
  for (const [name, isElsewhere, room, expected] of [['new', false, 0, 403], ['new', false, 1, 200], ['known', false, 0, 403], ['known', false, 1, 200], ['known', true, 0, 200]]) {
    start();
    withRoomFor(room + (isElsewhere ? 1 : 0));
    if (isElsewhere) { store.tables.projects.push({ ...store.tables.projects[0], id: 11 }); enrol('known', 'active', 11); }
    const before = store.tables.project_participants.length;
    const { statusCode } = await callRoute(route, 'POST', { body: { projectId: 10, newParticipant: { participant: person(name), group: '' } }, orgContext });
    assert.deepEqual([statusCode, store.tables.project_participants.length - before], [expected, expected === 200 ? 1 : 0], `${name}, room for ${room}`);
  }
});

test('an import with an empty row is refused before anybody is saved', async () => {
  for (const [empty, says] of [[null, 'is missing'], [0, "can't be read"], ['text', "can't be read"]]) {
    const { statusCode, body } = await answerFor([person('ann'), empty], () => {}).catch((error) => ({ statusCode: error.statusCode, body: { error: error.message } }));
    assert.deepEqual([statusCode, body.error, saved('ann')], [400, `The list of people can't be read: a row ${says}`, undefined]);
  }
});

test('an import: more people than one request may hold are refused, and nobody is saved', async () => {
  const { statusCode, body } = await answerFor(people(PEOPLE_PER_REQUEST + 1), () => {}).catch((error) => ({ statusCode: error.statusCode, body: { error: error.message } }));
  assert.deepEqual([statusCode, body.error], [400, 'The list of people has more than 50 in it']);
  assert.equal(store.tables.participants.length, 1);
  assert.equal((await answerFor(people(PEOPLE_PER_REQUEST), () => {})).statusCode, 200);
});

test('an import, and one person by hand: a project without a client of the organization is refused with the reason, and nobody is saved', async () => {
  const noClient = () => { store.tables.projects[0].trainingRecipientId = null; };
  const anothersClient = () => { store.tables.training_recipients[0].sub_organizationId = 3; };
  for (const prepare of [noClient, anothersClient]) {
    const { statusCode, body } = await answerFor([person('ann')], prepare).catch((error) => ({ statusCode: error.statusCode, body: { error: error.message } }));
    assert.equal(statusCode, 400);
    assert.match(body.error, /^Project has no training recipient/);
    assert.equal(saved('ann'), undefined);
    const route = (await import('../../src/pages/api/projects/db-create-project_participant.js')).default;
    const byHand = { projectId: 10, newParticipant: { participant: person('ann'), group: 'Red' } };
    const refused = await callRoute(route, 'POST', { body: byHand, orgContext });
    assert.equal(refused.statusCode, 400);
    assert.match(refused.body.error, /must be linked to a training recipient/);
    assert.deepEqual([saved('ann'), store.tables.groups ?? []], [undefined, []]);
  }
});

test('an import: a person with the same address in another sub-organization is somebody else', async () => {
  const { imported } = await importPeople([person('known', 'Learner', { tag: 'new' })], () => { store.tables.participants[0].sub_organization = 2; });
  assert.deepEqual(imported.map(({ status }) => status), ['created']);
  const [there, here] = store.tables.participants;
  assert.deepEqual([there.sub_organization, there.tag ?? null, here.sub_organization, here.tag], [2, null, 1, 'new']);
  assert.deepEqual(store.tables.project_participants.map(({ participantId }) => participantId), [here.id]);
});

test('an import: somebody who was taken out of the project is in it again, once', async () => {
  await importPeople([person('known')], () => enrol('known', 'removed'));
  assert.deepEqual(store.tables.project_participants.map(({ participantId, status }) => [participantId, status]), [['known', 'active']]);
});

test('an import: when a tool login can not be saved, that person is not either, and it says so', async () => {
  const login = (name) => ({ toolAccess: { tool: 'T', username: name, accessCode: 'c' } });
  const { imported, errors } = await importPeople(['ann', 'bob', 'cat'].map((name) => person(name, 'Learner', login(name))), () => {
    refuseMany('toolAccesses', ({ username }) => username === 'bob', Object.assign(new Error('refused'), { code: 'P2000' }));
  });
  assert.deepEqual([imported.map(({ firstName }) => firstName), errors.map(({ email }) => email)], [['ann', 'cat'], ['bob@example.test']]);
  assert.deepEqual([saved('bob'), store.tables.project_participants.length, store.tables.toolAccesses.length], [undefined, 2, 2]);
});

const people = (count) => Array.from({ length: count }, (_, index) => person(`p${index}`));
const answerTo = (part) => ({ data: {
  errors: [{ email: part[0].email, error: 'No.' }], withoutRole: [{ email: part[1].email, error: 'No role.' }], alreadyHere: [{ email: part[2].email, error: 'Kept.' }],
  summary: { total: part.length, successful: part.length - 1, failed: 1, newParticipants: part.length - 2, existingParticipants: 1 }
} });

test('a long file goes in parts, one after the other, and gives one result', async () => {
  const sent = [];
  let busy = 0;
  const file = people(PEOPLE_PER_REQUEST * 2 + 20);
  const result = await importInParts(file, async (part) => {
    assert.equal(busy, 0);
    busy += 1;
    await new Promise((resolve) => { setTimeout(resolve, 2); });
    busy -= 1;
    sent.push(part);
    return answerTo(part);
  });
  assert.deepEqual(sent.map(({ length }) => length), [50, 50, 20]);
  assert.deepEqual(sent.flat(), file);
  assert.deepEqual(result.summary, { total: 120, successful: 117, failed: 3, newParticipants: 114, existingParticipants: 3 });
  assert.deepEqual([result.errors, result.withoutRole, result.alreadyHere].map((list) => list.map(({ email }) => email)), [
    ['p0@example.test', 'p50@example.test', 'p100@example.test'], ['p1@example.test', 'p51@example.test', 'p101@example.test'], ['p2@example.test', 'p52@example.test', 'p102@example.test']
  ]);
});

test('an import that is cut off says how far it came and what to do, and sends no more', async (t) => {
  t.mock.method(console, 'error', () => {});
  const AGAIN = 'Some of the people after those can be saved too. Import the same file again: nobody is added twice.';
  for (const [failure, reason] of [[{ status: 'PARSING_ERROR', originalStatus: 504 }, AGAIN], [{ status: 500, data: { error: 'Internal Server Error' } }, AGAIN], [{ status: 403, data: { error: 'Subscription inactive' } }, 'Subscription inactive']]) {
    let asked = 0;
    const { errors, summary } = await importInParts(people(200), async (part) => {
      asked += 1;
      if (asked === 2) throw failure;
      return answerTo(part);
    });
    assert.equal(asked, 2);
    assert.deepEqual(errors.at(-1), { email: 'The import stopped after 50 of 200 people', error: reason });
    assert.deepEqual([summary.total, summary.successful, summary.stopped], [200, 49, `The import stopped after 50 of 200 people. ${reason}`]);
  }
});

test('the window reads the result where the command has it, and shows who has no role', () => {
  const read = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');
  const table = 'sections/apps/project-manager/Poject-page/Participants/components/ParticipantsTable/';
  assert.match(read(`${table}ParticipantsTable.js`), /success: true,\s+data: result\.payload\.data\n/);
  assert.match(read(`${table}AddParticipantOptionsDialog.js`), /result\.data\.withoutRole/);
  // One person, refused: the reason of the command, in the form, and no error of a field that would switch the button off
  assert.match(read(`${table}ParticipantsTable.js`), /participantCommands\.addParticipant\([^]*?error: \{ message: result\.payload\?\.error \}/);
  assert.match(read(`${table}AddParticipantOptionsDialog.js`), /\{formik\.status\}/);
  assert.doesNotMatch(read(`${table}AddParticipantOptionsDialog.js`), /submit:/);
  assert.match(read(`${table}AddParticipantOptionsDialog.js`), /<strong>\{importResult\.stopped\}<\/strong>/, 'in sight, and not only in the list that opens');
  assert.match(read('store/commands/participantCommands.js'), /const data = await importInParts\(participants,[^]*?return \{ data, command \};/);
});
