// Run with: node --test tests/unit/projectRoutesGuarded.test.mjs
//
// Reads the project routes that have been moved onto the organization guards and
// checks, method by method, that a guard comes before the first database call.
// The list grows as routes are moved; a route on it cannot quietly lose its guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${ROOT}src/pages/api/${path}`, 'utf8');

// Routes under src/pages/api whose every method starts with an organization check.
const GUARDED = [
  'projects/db-create-project.js',
  'projects/instructors.js',
  'projects/parking-lot.js',
  'projects/checklist-participant-progress.js',
  'projects/training-report-data.js',
  'projects/db-delete-many-project_participant.js',
  'projects/move-participant-between-events.js',
  'projects/available-roles.js',
  'projects/db-count-enrollee.js',
  'projects/fetch-project-settings.js',
  'projects/update-project-settings.js',
  'projects/import-curriculum-schedule.js',
  'projects/[projectId]/topics.js',
  'projects/[projectId]/topics/[topicId].js',
  'projects/db-create-multiple-participants.js',
  'projects/import-agenda.js',
  'projects/checklist-progress.js',
  'participants/fetch-event-participants-with-tools.js',
  'participants/[participantId]/tool-access.js',
  'participants/[participantId]/tool-access/[toolAccessId].js',
  'courses/curriculum-assignments.js',
  'score-cards/createAssessment.js',
  'score-cards/updateAssessment.js',
  'score-cards/deleteAssessment.js',
  'score-cards/getCourseAssessments.js',
  'score-cards/getCurriculumAssessments.js',
  'score-cards/getAssessmentStatus.js',
  'score-cards/configureCurriculumOverride.js',
  'score-cards/configureProjectOverride.js',
  'score-cards/toggleAssessmentForProject.js',
  'score-cards/recordScore.js',
  'score-cards/overrideScore.js',
  'score-cards/getProjectAssessments.js',
  'score-cards/getParticipantScores.js',
  'score-cards/getAttemptHistory.js',
  'events/[eventId]/index.js',
  'events/get-progress.js',
  'events/save-module-progress.js',
  'events/reset-module-progress.js',
  'events/sync-course-progress.js',
  'events/fetchBySubOrganization.js',
  'groups/assign-curriculum.js',
  'groups/remove-curriculum.js',
  'groups/fetch-group-curriculums.js',
  'groups/fetch-available-curriculums.js',
  'groups/calculate-progress.js',
  'groups/clear-progress-cache.js',
  'participants/get-note.js',
  'participants/update-note.js',
  'participants/checklist-items.js',
  'participants/learning-activities.js',
  'training-recipients/fetch-participants.js',
  'projects/updateAttendanceStatus.js'
];

// What counts as an organization check: a route guard, a scoped helper, or the caller's
// sub-organizations read through the tenancy rule (for a filter the route builds itself).
const GUARD = new RegExp(
  '\\b(' +
    [
      // route guards
      'requireProject', 'requireEvent', 'requireGroup', 'requireEnrollee', 'requireAssessment', 'requireScore',
      // guards for learning content and for participants' tools
      'requireCourse', 'requireModule', 'requireCurriculum', 'requireParticipant', 'requireToolAccess',
      // guards for enrolments, as other routes on main use them
      'requireEnrolment', 'requireEnrolments',
      // the caller's sub-organizations, read for a filter the route builds itself
      'readSubOrganizationIds', 'subOrgIdsOf',
      // scoped helpers
      'scopedFindFirst', 'scopedFindUnique', 'scopedFindMany', 'scopedCreate', 'scopedUpdate', 'scopedDelete'
    ].join('|') +
    ')\\('
);
// A database call on the shared client or inside a transaction.
const DATABASE_CALL = /\b(prisma|tx)\.[a-z_][A-Za-z_]*\.(findMany|findFirst|findUnique|count|aggregate|groupBy|create|createMany|update|updateMany|upsert|delete|deleteMany)\(/;
// A lookup of the signed-in user's own row by the verified id: allowed before the guard.
const OWN_USER_LOOKUP = /prisma\.user\.findUnique\(\{\s*where: \{ workos_user_id: (orgContext|req\.orgContext)\.userId \}/g;

function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|[^:'"`\\])\/\/.*$/, '$1'))
    .join('\n');
}

// The handler of each HTTP method in a createHandler({...}) call. A method is written either
// in place (`GET: async (req, res) => { ... }`) or by name (`GET: handleGet`); for a name,
// the body is the function of that name.
function methodSections(source) {
  const marks = [...source.matchAll(/(?:^  |^export default createHandler\(\{ (?:scope: '[a-z]+', )?)(GET|POST|PUT|DELETE|PATCH): /gm)];
  assert.ok(marks.length > 0, 'the route has method handlers');
  return marks.map((mark, index) => {
    const inPlace = source.slice(mark.index, index + 1 < marks.length ? marks[index + 1].index : source.length);
    const named = /^  (?:GET|POST|PUT|DELETE|PATCH): ([A-Za-z_]\w*),?\s*$/m.exec(inPlace.split('\n')[0]);
    if (!named) {
      return { method: mark[1], body: inPlace };
    }
    const start = source.search(new RegExp(`^(?:async )?function ${named[1]}\\(`, 'm'));
    assert.ok(start >= 0, `the handler ${named[1]} is a function in the same file`);
    const rest = source.slice(start + 1);
    const end = rest.search(/^(?:async )?function |^export default /m);
    return { method: mark[1], body: source.slice(start, end === -1 ? source.length : start + 1 + end) };
  });
}

// The body of a function defined in the same file, or '' when there is none of that name.
function functionBody(source, name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  if (start === -1) {
    return '';
  }
  const rest = source.slice(start + 1);
  const end = rest.search(/^(?:async )?function |^export default /m);
  return source.slice(start, end === -1 ? source.length : start + 1 + end);
}

// A method's code as it really runs: where it calls a function of the same file, that
// function's body stands in for the call. Without this, a method that only checks its
// input and hands the work on would look as if it touched no record at all.
function withCalledFunctions(source, body, seen = new Set()) {
  return body.replace(/\b([A-Za-z_]\w*)\(/g, (call, name) => {
    if (seen.has(name) || body.startsWith(`async function ${name}(`) || body.startsWith(`function ${name}(`)) {
      return call;
    }
    const called = functionBody(source, name);
    if (!called) {
      return call;
    }
    return `${withCalledFunctions(source, called, new Set([...seen, name]))}\n${call}`;
  });
}

function check(file, source) {
  const problems = [];
  for (const { method, body: written } of methodSections(source)) {
    const body = withCalledFunctions(source, written);
    const code = body.replace(OWN_USER_LOOKUP, 'OWN_USER_LOOKUP(');
    const firstCall = code.search(DATABASE_CALL);
    if (firstCall === -1) {
      continue; // this method touches no record
    }
    const firstGuard = code.search(GUARD);
    if (firstGuard === -1) {
      problems.push(`${file} ${method}: database call with no organization check`);
    } else if (firstGuard > firstCall) {
      problems.push(`${file} ${method}: database call before the organization check`);
    }
  }
  return problems;
}

test('every method of the moved project routes checks the organization before its first database call', () => {
  const problems = [];
  for (const file of GUARDED) {
    problems.push(...check(file, withoutComments(read(file))));
  }
  assert.deepEqual(problems, []);
});

test('a route that uses the project guard takes the project id from it, not from the request again', () => {
  let checked = 0;
  for (const file of GUARDED) {
    const source = withoutComments(read(file));
    if (!/\brequireProject\(/.test(source)) {
      continue; // looks its project up through a scoped helper instead
    }
    assert.doesNotMatch(source, /parseInt\(\s*(req\.(query|body)\.)?projectId\b/, `${file}: the project id comes from the guard`);
    checked += 1;
  }
  assert.ok(checked >= 10, `routes on the project guard (${checked})`);
  assert.equal(GUARDED.length, 53);
});

test('the check itself can tell a guarded method from an unguarded one', () => {
  const guarded = `export default createHandler({
  GET: async (req, res) => {
    const project = await requireProject(req, req.query.projectId);
    return res.json(await prisma.events.findMany({ where: { projectId: project.id } }));
  }
});`;
  assert.deepEqual(check('sample.js', guarded), []);

  const unguarded = guarded.replace('    const project = await requireProject(req, req.query.projectId);\n', '    const project = { id: parseInt(req.query.projectId) };\n');
  assert.deepEqual(check('sample.js', unguarded), ['sample.js GET: database call with no organization check']);

  const tooLate = `export default createHandler({
  DELETE: async (req, res) => {
    await prisma.events.delete({ where: { id: 5 } });
    await requireProject(req, req.query.projectId);
  }
});`;
  assert.deepEqual(check('sample.js', tooLate), ['sample.js DELETE: database call before the organization check']);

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
  assert.deepEqual(check('sample.js', mixed), ['sample.js PUT: database call with no organization check']);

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
  assert.deepEqual(check('sample.js', byName), ['sample.js GET: database call with no organization check']);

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
  assert.deepEqual(check('sample.js', handsOn('')), ['sample.js GET: database call with no organization check']);
  assert.deepEqual(check('sample.js', handsOn('  const project = await requireProject(req, req.query.id);\n')), []);

  // A guard written only in a comment does not count.
  const commented = withoutComments(guarded.replace('    const project = await requireProject(req, req.query.projectId);', '    // const project = await requireProject(req, req.query.projectId);\n    const project = { id: 1 };'));
  assert.deepEqual(check('sample.js', commented), ['sample.js GET: database call with no organization check']);
});
