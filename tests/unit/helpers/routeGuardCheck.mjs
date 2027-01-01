// Reads a route's source and checks, method by method, that the organization is checked
// before the first database call. A route on a list cannot quietly lose its check.
// Used by the guarded*Routes tests; its own tests are in routeGuardCheck.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => withoutComments(readFileSync(`${ROOT}src/pages/api/${path}`, 'utf8'));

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
      'scopedFindFirst', 'scopedFindUnique', 'scopedFindMany', 'scopedCreate', 'scopedUpdate', 'scopedDelete',
      // a question through req.db, which has the filter. Not req.db.$raw, which has none
      'req\\.db\\.(?!\\$)\\w+\\.\\w+'
    ].join('|') +
    ')\\('
);
// A database call on the shared client or inside a transaction.
const DATABASE_CALL = /\b(prisma|tx)\.[a-z_][A-Za-z_]*\.(findMany|findFirst|findUnique|count|aggregate|groupBy|create|createMany|update|updateMany|upsert|delete|deleteMany)\(/;
// A lookup of the signed-in user's own row by the verified id: allowed before the guard.
const OWN_USER_LOOKUP = /prisma\.user\.findUnique\(\{\s*where: \{ workos_user_id: (orgContext|req\.orgContext)\.userId \}/g;

export function withoutComments(source) {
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

export function checkMethods(file, source) {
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

/** The methods, over all these routes, that do not check the organization first. Empty when all is well. */
export function uncheckedMethods(routes) {
  return routes.flatMap((file) => checkMethods(file, read(file)));
}

/** The routes that use the project guard but read the project id from the request again. */
export function projectIdReadAgain(routes) {
  return routes.filter((file) => {
    const source = read(file);
    return /\brequireProject\(/.test(source) && /parseInt\(\s*(req\.(query|body)\.)?projectId\b/.test(source);
  });
}
