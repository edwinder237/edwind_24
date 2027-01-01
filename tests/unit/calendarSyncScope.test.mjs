// Run with: node --test tests/unit/calendarSyncScope.test.mjs
// A full calendar sync takes only events of the caller's own organisation.
// Two organisations, A and B, share one in-memory event list; the sync's
// where clause is applied to it the way the database would.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildFullSyncWhere } from '../../src/lib/calendar/syncScope.js';

const NOW = new Date('2027-01-15T12:00:00Z');
const FUTURE = new Date('2027-02-01T10:00:00Z');
const PAST = new Date('2026-12-01T10:00:00Z');

// Organisation A has sub-organisations 1 and 2; organisation B has 3
const projects = {
  10: { id: 10, sub_organizationId: 1, projectStatus: 'scheduled' },
  11: { id: 11, sub_organizationId: 2, projectStatus: 'in_progress' },
  12: { id: 12, sub_organizationId: 1, projectStatus: 'completed' },
  13: { id: 13, sub_organizationId: 1, projectStatus: 'started' }, // as the form used to save it
  20: { id: 20, sub_organizationId: 3, projectStatus: 'scheduled' },
};
const events = [
  { id: 1, projectId: 10, end: FUTURE },
  { id: 2, projectId: 10, end: PAST },
  { id: 3, projectId: 11, end: FUTURE },
  { id: 4, projectId: 12, end: FUTURE },
  { id: 5, projectId: 20, end: FUTURE },
  { id: 6, projectId: 20, end: PAST },
  { id: 7, projectId: 13, end: FUTURE },
];

// Applies the subset of a Prisma where clause that the sync uses
function matches(event, where) {
  const project = projects[event.projectId];
  if (where.projectId !== undefined && event.projectId !== where.projectId) return false;
  if (where.end?.gte && !(event.end >= where.end.gte)) return false;
  const p = where.project || {};
  if (p.sub_organizationId?.in && !p.sub_organizationId.in.includes(project.sub_organizationId)) return false;
  if (p.projectStatus.in && !p.projectStatus.in.includes(project.projectStatus)) return false;
  if (p.projectStatus.notIn?.includes(project.projectStatus)) return false;
  // Any other key would be unchecked here: refuse it, so the test stays honest
  for (const key of Object.keys(where)) assert.ok(['projectId', 'end', 'project'].includes(key), `unexpected key ${key}`);
  for (const key of Object.keys(p)) assert.ok(['sub_organizationId', 'projectStatus', 'CreatedBy'].includes(key), `unexpected project key ${key}`);
  return true;
}
const sync = (input) => events.filter((e) => matches(e, buildFullSyncWhere({ now: NOW, viewAllProjects: true, ...input }))).map((e) => e.id);

test('organisation A gets only its own events, organisation B only its own', () => {
  assert.deepEqual(sync({ subOrganizationIds: [1, 2] }), [1, 3, 7]);
  assert.deepEqual(sync({ subOrganizationIds: [3] }), [5]);
  assert.deepEqual(sync({ subOrganizationIds: [1, 2], futureOnly: false }), [1, 2, 3, 7]);
  assert.deepEqual(sync({ subOrganizationIds: [3], futureOnly: false }), [5, 6]);
});

test('a closed project stays out, and can be asked for to say so', () => {
  assert.deepEqual(sync({ subOrganizationIds: [1, 2], closed: true }), [4]);
  const { project: { projectStatus } } = buildFullSyncWhere({ subOrganizationIds: [1], viewAllProjects: true });
  assert.deepEqual(projectStatus, { notIn: ['completed', 'on_hold', 'cancelled', 'archived', 'deleted'] });
});

test("asking for the other organisation's project returns nothing", () => {
  assert.deepEqual(sync({ subOrganizationIds: [1, 2], projectId: 20 }), []);
  assert.deepEqual(sync({ subOrganizationIds: [3], projectId: '10' }), []);
  assert.deepEqual(sync({ subOrganizationIds: [1, 2], projectId: 10 }), [1]);
});

test('no organisation means no sync (fails closed)', () => {
  for (const subOrganizationIds of [undefined, null, [], ['1'], [null], 'all']) {
    assert.throws(() => buildFullSyncWhere({ subOrganizationIds }), /organisation/);
  }
});

test('a project id must be a whole number', () => {
  for (const projectId of ['abc', '10; drop', 1.5, -3, '0']) {
    assert.throws(() => buildFullSyncWhere({ subOrganizationIds: [1], viewAllProjects: true, projectId }), /project/);
  }
  assert.deepEqual(buildFullSyncWhere({ subOrganizationIds: [1], viewAllProjects: true, projectId: '', now: NOW }).projectId, undefined);
});

test('the sync route and service are wired to the organisation check', async () => {
  const route = await readFile(new URL('../../src/pages/api/calendar-integrations/sync.js', import.meta.url), 'utf8');
  assert.match(route, /const subOrganizationIds = req\.orgContext\?\.subOrganizationIds;/);
  assert.match(route, /status\(403\)/);
  assert.match(route, /syncAllProjectEvents\(user\.id, projectId, \{ futureOnly, subOrganizationIds, viewAllProjects \}\)/);

  const service = await readFile(new URL('../../src/lib/calendar/calendarSyncService.js', import.meta.url), 'utf8');
  const body = service.slice(service.indexOf('export async function syncAllProjectEvents'));
  const whereAt = body.indexOf('buildFullSyncWhere(');
  const findAt = body.indexOf('prisma.events.findMany({\n    where: whereClause');
  assert.ok(whereAt !== -1 && findAt > whereAt, 'events are read only with the organisation clause');
  assert.doesNotMatch(body.slice(0, body.indexOf('export async function storeIntegration')), /projectId: parseInt\(projectId\)/);
});
