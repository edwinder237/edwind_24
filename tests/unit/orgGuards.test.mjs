// Run with: node --test tests/unit/orgGuards.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrgGuards } from '../../src/lib/api/orgGuardsCore.js';

// Two made-up organizations. A has sub-organizations 1 and 2, B has 7.
const ORG_A = { orgContext: { organizationId: 'org-a', subOrganizationIds: [1, 2] } };
const ORG_B = { orgContext: { organizationId: 'org-b', subOrganizationIds: [7] } };

const DATA = {
  projects: [
    { id: 10, title: 'A one', sub_organizationId: 1 },
    { id: 11, title: 'A two', sub_organizationId: 2 },
    { id: 70, title: 'B one', sub_organizationId: 7 }
  ],
  events: [
    { id: 100, projectId: 10 },
    { id: 110, projectId: 11 },
    { id: 700, projectId: 70 }
  ],
  groups: [
    { id: 200, projectId: 10 },
    { id: 270, projectId: 70 }
  ],
  project_participants: [
    { id: 300, projectId: 10 },
    { id: 311, projectId: 11 },
    { id: 370, projectId: 70 }
  ]
};

// A stand-in database client: just enough of findFirst for the filters the guards build.
function standInClient(data = DATA) {
  const seen = [];
  const matches = (row, where) =>
    Object.entries(where).every(([key, condition]) => {
      if (key === 'project') {
        const project = data.projects.find((p) => p.id === row.projectId);
        return Boolean(project) && matches(project, condition);
      }
      if (condition && typeof condition === 'object' && Array.isArray(condition.in)) {
        return condition.in.includes(row[key]);
      }
      return row[key] === condition;
    });
  const model = (name) => ({
    findFirst: async (query) => {
      seen.push({ model: name, query });
      const row = data[name].find((candidate) => matches(candidate, query.where));
      return row ? { ...row } : null;
    }
  });
  return { seen, projects: model('projects'), events: model('events'), groups: model('groups'), project_participants: model('project_participants') };
}

const notFound = (what) => (error) => error.statusCode === 404 && error.message === `${what} not found`;
const badRequest = (error) => error.statusCode === 400;

test('a project of the caller\'s organization is returned, in any of its sub-organizations', async () => {
  const { requireProject } = createOrgGuards(standInClient());
  assert.equal((await requireProject(ORG_A, 10)).title, 'A one');
  assert.equal((await requireProject(ORG_A, '11')).title, 'A two');
  assert.equal((await requireProject(ORG_B, 70)).title, 'B one');
});

test('another organization\'s project is not found, exactly like one that does not exist', async () => {
  const { requireProject } = createOrgGuards(standInClient());
  await assert.rejects(requireProject(ORG_A, 70), notFound('Project'));
  await assert.rejects(requireProject(ORG_B, 10), notFound('Project'));
  await assert.rejects(requireProject(ORG_A, 999), notFound('Project'));

  // The two refusals are indistinguishable.
  const foreign = await requireProject(ORG_A, 70).catch((error) => error);
  const missing = await requireProject(ORG_A, 999).catch((error) => error);
  assert.deepEqual([foreign.statusCode, foreign.message, foreign.code], [missing.statusCode, missing.message, missing.code]);
});

test('events, groups and enrolments are found only through a project of the caller', async () => {
  const guards = createOrgGuards(standInClient());

  assert.equal((await guards.requireEvent(ORG_A, 100)).id, 100);
  assert.equal((await guards.requireGroup(ORG_A, 200)).id, 200);
  assert.equal((await guards.requireEnrollee(ORG_A, 300)).id, 300);

  await assert.rejects(guards.requireEvent(ORG_A, 700), notFound('Event'));
  await assert.rejects(guards.requireGroup(ORG_A, 270), notFound('Group'));
  await assert.rejects(guards.requireEnrollee(ORG_A, 370), notFound('Participant'));

  await assert.rejects(guards.requireEvent(ORG_B, 100), notFound('Event'));
  await assert.rejects(guards.requireGroup(ORG_B, 200), notFound('Group'));
  await assert.rejects(guards.requireEnrollee(ORG_B, 300), notFound('Participant'));
});

test('with a project named, the child must be in that very project', async () => {
  const guards = createOrgGuards(standInClient());

  assert.equal((await guards.requireEnrollee(ORG_A, 300, { projectId: 10 })).id, 300);
  assert.equal((await guards.requireEvent(ORG_A, 100, { projectId: '10' })).id, 100);
  assert.equal((await guards.requireGroup(ORG_A, 200, { projectId: 10 })).id, 200);

  // The caller's own records, but of their other project: not this project's.
  await assert.rejects(guards.requireEnrollee(ORG_A, 311, { projectId: 10 }), notFound('Participant'));
  await assert.rejects(guards.requireEvent(ORG_A, 110, { projectId: 10 }), notFound('Event'));
  await assert.rejects(guards.requireGroup(ORG_A, 200, { projectId: 11 }), notFound('Group'));

  // Naming another organization's project does not open its children.
  await assert.rejects(guards.requireEnrollee(ORG_A, 370, { projectId: 70 }), notFound('Participant'));
  await assert.rejects(guards.requireEvent(ORG_A, 700, { projectId: 70 }), notFound('Event'));
});

test('the organization always comes from the caller\'s context, never from what the route passes', async () => {
  const client = standInClient();
  const guards = createOrgGuards(client);

  // A route cannot widen the lookup through the options: only select and include are passed on.
  await assert.rejects(
    guards.requireProject(ORG_A, 70, { where: { id: 70 }, sub_organizationId: 7, subOrganizationIds: [7] }),
    notFound('Project')
  );
  await guards.requireProject(ORG_A, 10, { select: { id: true }, include: { groups: true }, where: { id: 70 } });

  for (const { query } of client.seen) {
    assert.deepEqual(query.where.sub_organizationId, { in: [1, 2] });
    assert.deepEqual(Object.keys(query).filter((key) => !['where', 'select', 'include'].includes(key)), []);
  }
  assert.deepEqual(client.seen.at(-1).query, { where: { id: 10, sub_organizationId: { in: [1, 2] } }, select: { id: true }, include: { groups: true } });
});

test('without a usable organization context, or with something that is not an id, nothing is looked up', async () => {
  const client = standInClient();
  const guards = createOrgGuards(client);

  for (const req of [undefined, null, {}, { orgContext: null }, { orgContext: {} }, { orgContext: { subOrganizationIds: '1,2' } },
    { orgContext: { subOrganizationIds: [1, '2'] } }]) {
    await assert.rejects(guards.requireProject(req, 10), badRequest);
    await assert.rejects(guards.requireEvent(req, 100), badRequest);
    await assert.rejects(guards.requireGroup(req, 200), badRequest);
    await assert.rejects(guards.requireEnrollee(req, 300), badRequest);
  }

  for (const id of [undefined, null, '', 0, -10, '10abc', '10 OR 1=1', 1.5, [10], { id: 10 }, { in: [10, 70] }, true]) {
    await assert.rejects(guards.requireProject(ORG_A, id), badRequest, `not an id: ${JSON.stringify(id)}`);
    await assert.rejects(guards.requireEnrollee(ORG_A, 300, { projectId: id === undefined || id === null ? 'x' : id }), badRequest);
  }

  assert.deepEqual(client.seen, [], 'the database was never asked');
});

test('an organization with no sub-organizations reaches nothing', async () => {
  const guards = createOrgGuards(standInClient());
  const empty = { orgContext: { subOrganizationIds: [] } };
  await assert.rejects(guards.requireProject(empty, 10), notFound('Project'));
  await assert.rejects(guards.requireEvent(empty, 100), notFound('Event'));
});
