// Run with: node --test tests/unit/calendarEventLinks.test.mjs
// An event's course, support activity and room must belong to the caller's
// organisation, and a full sync follows the project list's role rule.
// Two organisations: A (sub-organisations 1, 2) and B (3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readEventLinks, verifyEventLinks } from '../../src/lib/calendar/eventLinks.js';
import { buildFullSyncWhere } from '../../src/lib/calendar/syncScope.js';

// In-memory stand-in for the three Prisma lookups, applying their where clauses
const data = {
  courses: [{ id: 1, sub_organizationId: 1 }, { id: 2, sub_organizationId: 3 }],
  supportActivities: [{ id: 5, curriculum: { sub_organizationId: 2 } }, { id: 6, curriculum: { sub_organizationId: 3 } }],
  rooms: [{ id: 8, training_recipient: { sub_organizationId: 1 } }, { id: 9, training_recipient: { sub_organizationId: 3 } }],
};
const subOrgOf = (model, row) =>
  model === 'courses' ? row.sub_organizationId : model === 'supportActivities' ? row.curriculum.sub_organizationId : row.training_recipient.sub_organizationId;
const db = Object.fromEntries(
  Object.keys(data).map((model) => [
    model,
    {
      findFirst: async ({ where }) => {
        const ids = where.sub_organizationId?.in || where.curriculum?.sub_organizationId?.in || where.training_recipient?.sub_organizationId?.in;
        assert.ok(Array.isArray(ids), `${model} lookup is limited to the organisation`);
        return data[model].find((row) => row.id === where.id && ids.includes(subOrgOf(model, row))) || null;
      },
    },
  ])
);
const A = [1, 2];
const B = [3];

test("an organisation may link its own course, activity and room", async () => {
  await verifyEventLinks(db, A, readEventLinks({ courseId: '1', supportActivityId: 5, roomId: 8 }));
  await verifyEventLinks(db, B, readEventLinks({ courseId: 2, supportActivityId: '6', roomId: 9 }));
});

test("linking the other organisation's course, activity or room is refused", async () => {
  for (const input of [{ courseId: 2 }, { supportActivityId: 6 }, { roomId: 9 }]) {
    await assert.rejects(verifyEventLinks(db, A, readEventLinks(input)), /not found/, JSON.stringify(input));
  }
  for (const input of [{ courseId: 1 }, { supportActivityId: 5 }, { roomId: 8 }]) {
    await assert.rejects(verifyEventLinks(db, B, readEventLinks(input)), /not found/, JSON.stringify(input));
  }
  await assert.rejects(verifyEventLinks(db, A, readEventLinks({ courseId: 999 })), /not found/);
  await assert.rejects(verifyEventLinks(db, [], readEventLinks({ courseId: 1 })), /not found/);
});

test('unlinking and leaving out need no check; bad ids are refused', async () => {
  assert.deepEqual(readEventLinks({}), {});
  assert.deepEqual(readEventLinks({ courseId: null, roomId: '' }), { courseId: null, roomId: null });
  await verifyEventLinks(db, [], readEventLinks({ courseId: null, roomId: '' }));
  for (const bad of ['abc', '1.5', -1, 0, '2; x']) {
    assert.throws(() => readEventLinks({ roomId: bad }), /Invalid room/);
  }
});

test('the create and update event routes check links before saving', async () => {
  for (const name of ['db-create-event', 'db-update-event']) {
    const route = await readFile(new URL(`../../src/pages/api/calendar/${name}.js`, import.meta.url), 'utf8');
    const checkAt = route.indexOf('await verifyEventLinks(prisma, req.orgContext.subOrganizationIds, links);');
    const saveAt = Math.max(route.indexOf('prisma.events.create('), route.indexOf('tx.events.update('));
    assert.ok(checkAt !== -1 && saveAt > checkAt, `${name} checks links before saving`);
    assert.doesNotMatch(route, /newEvent\.(courseId|roomId|supportActivityId)|event\.(courseId|roomId|supportActivityId)/, `${name} uses only checked ids`);
  }
});

// ---------- the full sync follows the project list's role rule ----------

const STATUSES = ['scheduled'];
const projects = {
  10: { sub_organizationId: 1, CreatedBy: 'u-alice', projectStatus: 'scheduled' },
  11: { sub_organizationId: 1, CreatedBy: 'u-bob', projectStatus: 'scheduled' },
};
const events = [{ id: 1, projectId: 10 }, { id: 2, projectId: 11 }];
const pick = (where) =>
  events
    .filter((e) => {
      const p = projects[e.projectId];
      if (where.projectId !== undefined && where.projectId !== e.projectId) return false;
      if (!where.project.sub_organizationId.in.includes(p.sub_organizationId)) return false;
      if (where.project.CreatedBy !== undefined && where.project.CreatedBy !== p.CreatedBy) return false;
      return where.project.projectStatus.in.includes(p.projectStatus);
    })
    .map((e) => e.id);

test('a member limited to own projects syncs only the projects they created', () => {
  const base = { subOrganizationIds: [1], futureOnly: false, syncableStatuses: STATUSES };
  assert.deepEqual(pick(buildFullSyncWhere({ ...base, viewAllProjects: false, createdBy: 'u-alice' })), [1]);
  assert.deepEqual(pick(buildFullSyncWhere({ ...base, viewAllProjects: false, createdBy: 'u-bob' })), [2]);
  assert.deepEqual(pick(buildFullSyncWhere({ ...base, viewAllProjects: false, createdBy: 'u-alice', projectId: 11 })), []);
  assert.deepEqual(pick(buildFullSyncWhere({ ...base, viewAllProjects: true, createdBy: 'u-alice' })), [1, 2]);
});

test('without a known role or user, the sync is limited or refused (fails closed)', () => {
  const base = { subOrganizationIds: [1], syncableStatuses: STATUSES };
  for (const viewAllProjects of [undefined, 'true', 1, null]) {
    assert.throws(() => buildFullSyncWhere({ ...base, viewAllProjects }), /own projects/);
    assert.equal(buildFullSyncWhere({ ...base, viewAllProjects, createdBy: 'u-alice' }).project.CreatedBy, 'u-alice');
  }
});

test('the sync route decides the role the same way as the project list', async () => {
  const route = await readFile(new URL('../../src/pages/api/calendar-integrations/sync.js', import.meta.url), 'utf8');
  assert.match(route, /const viewAllProjects = req\.orgContext\.isAdmin === true \|\| canViewAll\(permissions, 'projects'\);/);
  assert.match(route, /syncAllProjectEvents\(user\.id, projectId, \{ futureOnly, subOrganizationIds, viewAllProjects \}\)/);
  const service = await readFile(new URL('../../src/lib/calendar/calendarSyncService.js', import.meta.url), 'utf8');
  assert.match(service, /createdBy: userId,/);
});
