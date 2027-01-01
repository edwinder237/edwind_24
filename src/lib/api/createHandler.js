/**
 * createHandler — Default-Secure API Route Factory
 *
 * Single entry point for creating API routes. Organization scoping
 * is ON by default so developers cannot accidentally ship unprotected routes.
 *
 * Usage:
 *   import { createHandler } from '../../../lib/api/createHandler';
 *
 *   export default createHandler({
 *     POST: async (req, res) => {
 *       const projects = await req.db.projects.findMany({});
 *       res.status(200).json({ projects });
 *     }
 *   });
 *
 * Scopes:
 *   'org'      (default) — full org scoping via withOrgScope, req.db available
 *   'admin'    — admin-only via withAdminScope, req.db available
 *   'auth'     — a member of an org who may not have selected one, via withOptionalOrgScope.
 *                With `newcomers: true` also somebody who never belonged to an org: there
 *                is no req.orgContext then, and the route may touch only their own record.
 *                With `switching: true` also somebody who can't work in the organization they
 *                selected, because it is off for one, but has another that is on: for the routes
 *                that select one. There is no req.orgContext then either
 *   'public'   — no auth required via withPublicScope.
 *                With `endsSession: true` nothing about the person is asked either: for the routes that
 *                only sign out
 *   'platform' — platform admins only (the owner console), via withPlatformScope;
 *                works across organizations, so there is no req.db
 *
 * accepts: what each method reads from the request (accepts.js). It is checked after the scope, so nobody
 * learns the fields of a route they may not use, and the handler gets the declared fields only.
 */

import {
  withOrgScope,
  withAdminScope,
  withAdminScopeSkipSubCheck,
  withOptionalOrgScope,
  withPublicScope,
} from '../middleware/withOrgScope.js';
import { withPlatformScope } from '../middleware/withPlatformScope.js';
import { asyncHandler, setFailureLogger } from '../errors/index.js';
import { logFailure } from '../errors/errorLog.js';
import { withVerifiedIdentity } from '../auth/sessionIdentity.js';
import { accepting } from './accepts.js';
import { createScopedDb } from './scopedDb.js';
import { withOneErrorShape } from './errorShape.js';
import { withRequestMemory } from './requestMemory.js';

// Failures are logged with their facts only (route pattern, kind, code), never their message
setFailureLogger(logFailure);

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

/**
 * @param {Object} options
 * @param {Function} [options.GET]    - GET handler
 * @param {Function} [options.POST]   - POST handler
 * @param {Function} [options.PUT]    - PUT handler
 * @param {Function} [options.DELETE] - DELETE handler
 * @param {Function} [options.PATCH]  - PATCH handler
 * @param {Object} [options.accepts] - For each method { query, body }: its fields and their kinds (accepts.js)
 * @param {'org'|'admin'|'auth'|'public'|'platform'} [options.scope='org'] - Security scope
 * @param {boolean} [options.skipSubscriptionCheck=false] - Skip subscription status validation
 * @param {boolean} [options.newcomers=false] - With scope 'auth': also people who still have to do the onboarding
 * @param {boolean} [options.switching=false] - With scope 'auth': also people who have to select another organization
 * @param {boolean} [options.endsSession=false] - With scope 'public': the route only signs out
 * @returns {Function} Next.js API route handler
 */
export function createHandler(options) {
  const {
    scope = 'org',
    accepts = {},
    skipSubscriptionCheck = false,
    newcomers = false,
    switching = false,
    endsSession = false,
  } = options;

  if (newcomers && scope !== 'auth') {
    throw new Error('createHandler: newcomers goes only with scope "auth"');
  }
  if (switching && scope !== 'auth') {
    throw new Error('createHandler: switching goes only with scope "auth"');
  }
  if (endsSession && scope !== 'public') {
    throw new Error('createHandler: endsSession goes only with scope "public"');
  }

  // Extract method handlers
  const methodHandlers = {};
  for (const method of HTTP_METHODS) {
    if (options[method]) {
      methodHandlers[method] = accepting(accepts[method], options[method]);
    }
  }
  const unknown = Object.keys(accepts).filter((method) => !methodHandlers[method]);
  if (unknown.length > 0) throw new Error(`createHandler: accepts names ${unknown.join(', ')}, without a handler for it`);

  if (Object.keys(methodHandlers).length === 0) {
    throw new Error('createHandler: at least one HTTP method handler (GET, POST, PUT, DELETE, PATCH) is required');
  }

  // Core handler: method routing + req.db attachment
  async function coreHandler(req, res) {
    // 1. Method validation
    const handler = methodHandlers[req.method];
    if (!handler) {
      res.setHeader('Allow', Object.keys(methodHandlers).join(', '));
      return res.status(405).json({
        error: 'Method not allowed',
        code: 'METHOD_NOT_ALLOWED',
        allowed: Object.keys(methodHandlers),
      });
    }

    // 2. Attach scoped DB if org context exists
    if (req.orgContext) {
      req.db = createScopedDb(req.orgContext);
    }

    // 3. Run the handler
    return await handler(req, res);
  }

  // Wrap with asyncHandler for centralized error catching
  let wrapped = asyncHandler(coreHandler);

  // Apply security scope (outermost layer)
  switch (scope) {
    case 'org':
      wrapped = withOrgScope(wrapped, { skipSubscriptionCheck });
      break;
    case 'admin':
      if (skipSubscriptionCheck) {
        wrapped = withAdminScopeSkipSubCheck(wrapped);
      } else {
        wrapped = withAdminScope(wrapped);
      }
      break;
    case 'auth':
      wrapped = withOptionalOrgScope(wrapped, { newcomers, switching });
      break;
    case 'public':
      wrapped = withPublicScope(wrapped, { endsSession });
      break;
    case 'platform':
      wrapped = withPlatformScope(wrapped);
      break;
    default:
      throw new Error(`createHandler: unknown scope "${scope}"`);
  }

  // Every no, also one from the scope checks above, goes out in the one shape of errorShape.js
  wrapped = withOneErrorShape(wrapped);

  // What the scope checks read, the route after them doesn't read again
  wrapped = withRequestMemory(wrapped);

  // Verify the caller's session first, for every scope, so that the scope
  // checks and the route code only ever see a verified identity.
  return withVerifiedIdentity(wrapped);
}
