// Run with: node --test tests/unit/routeGuardCheck.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMethods, projectIdReadAgain, uncheckedMethods, withoutComments } from './helpers/routeGuardCheck.mjs';

const ROUTES = [
  'projects/db-create-project.js',
  'projects/db-delete-many-project_participant.js',
  'projects/db-create-multiple-participants.js',
  'participants/fetch-event-participants-with-tools.js',
  'participants/[participantId]/tool-access.js',
  'participants/[participantId]/tool-access/[toolAccessId].js',
  'courses/curriculum-assignments.js',
  'participants/get-note.js',
  'participants/update-note.js'
];

test('every method of these routes checks the organization before its first database call', () => {
  assert.deepEqual(uncheckedMethods(ROUTES), []);
});

test('a route that uses the project guard takes the project id from it, not from the request again', () => {
  assert.deepEqual(projectIdReadAgain(ROUTES), []);
});

test('the check itself can tell a guarded method from an unguarded one', () => {
  const guarded = `export default createHandler({
  GET: async (req, res) => {
    const project = await requireProject(req, req.query.projectId);
    return res.json(await prisma.events.findMany({ where: { projectId: project.id } }));
  }
});`;
  assert.deepEqual(checkMethods('sample.js', guarded), []);

  const unguarded = guarded.replace('    const project = await requireProject(req, req.query.projectId);\n', '    const project = { id: parseInt(req.query.projectId) };\n');
  assert.deepEqual(checkMethods('sample.js', unguarded), ['sample.js GET: database call with no organization check']);

  const byReqDb = (question) => guarded.replace('await requireProject(req, req.query.projectId)', `await ${question}({ where: { id: 1 } })`);
  assert.deepEqual(checkMethods('sample.js', byReqDb('req.db.projects.findUnique')), [], 'req.db has the filter');
  assert.deepEqual(checkMethods('sample.js', byReqDb('req.db.$raw.projects.findUnique')), ['sample.js GET: database call with no organization check'], 'and its $raw has none');

  const tooLate = `export default createHandler({
  DELETE: async (req, res) => {
    await prisma.events.delete({ where: { id: 5 } });
    await requireProject(req, req.query.projectId);
  }
});`;
  assert.deepEqual(checkMethods('sample.js', tooLate), ['sample.js DELETE: database call before the organization check']);

  // One method guarded and another not: the unguarded one is still reported.
  const mixed = `export default createHandler({
  GET: async (req, res) => {
    const project = await requireProject(req, req.query.projectId);
    return res.json(await prisma.events.findMany({ where: { projectId: project.id } }));
  },
  PUT: async (req, res) => {
    return res.json(await prisma.events.update({ where: { id: 5 }, data: {} }));
  }
});`;
  assert.deepEqual(checkMethods('sample.js', mixed), ['sample.js PUT: database call with no organization check']);

  // Handlers given by name are followed to their function.
  const byName = `async function handleGet(req, res) {
  return res.json(await prisma.events.findMany({}));
}

async function handlePut(req, res) {
  const event = await requireEvent(req, req.query.id);
  return res.json(await prisma.events.update({ where: { id: event.id }, data: {} }));
}

export default createHandler({
  GET: handleGet,
  PUT: handlePut
});`;
  assert.deepEqual(checkMethods('sample.js', byName), ['sample.js GET: database call with no organization check']);

  // A method that only checks its input and hands the work to a function below is followed there.
  const handsOn = (guardLine) => `export default createHandler({
  GET: async (req, res) => {
    if (!req.query.id) {
      return res.status(400).json({});
    }
    return await listThings(req, res);
  }
});

async function listThings(req, res) {
${guardLine}  return res.json(await prisma.events.findMany({ where: { projectId: 5 } }));
}`;
  assert.deepEqual(checkMethods('sample.js', handsOn('')), ['sample.js GET: database call with no organization check']);
  assert.deepEqual(checkMethods('sample.js', handsOn('  const project = await requireProject(req, req.query.id);\n')), []);

  // A guard written only in a comment does not count.
  const commented = withoutComments(guarded.replace('    const project = await requireProject(req, req.query.projectId);', '    // const project = await requireProject(req, req.query.projectId);\n    const project = { id: 1 };'));
  assert.deepEqual(checkMethods('sample.js', commented), ['sample.js GET: database call with no organization check']);
});
