/**
 * Organization Scope Middleware
 *
 * Wraps API routes to enforce organization-level access control.
 * Validates user authentication, organization membership, and attaches
 * organization context to the request.
 *
 * Attaches to request:
 * req.orgContext = {
 *   organizationId: 'uuid',           // DB organization.id
 *   workosOrgId: 'org_xyz',           // WorkOS org ID
 *   title: 'ACME Corp',               // Organization name
 *   subOrganizationIds: [1, 2, 3],    // Accessible sub-org IDs
 *   selectedSubOrganizationId: 2,     // The person's own, which can be of another organization: see subOrganizationForNew
 *   role: 'Admin',                    // Original WorkOS role
 *   normalizedRole: 'admin',          // Normalized role (admin|user)
 *   isAdmin: true,                    // Convenience boolean
 *   permissions: ['projects:*', ...], // User permissions
 *   userId: 'user_xyz',               // WorkOS user ID
 *   claims: {...}                     // Full user claims
 * }
 *
 * Usage:
 * export default withOrgScope(async (req, res) => {
 *   const { organizationId, subOrganizationIds } = req.orgContext;
 *   // Your route logic with guaranteed org context
 * });
 *
 * What decides here and can't be read is no "no". The answer is 503 then: the person stays signed in, in the
 * organization they selected, and no cookie changes.
 *
 * Options:
 * - requireOrg: true (default) - Throw error if no org selected
 * - requireAdmin: false - Require admin role
 * - skipSubscriptionCheck: false - Skip subscription status validation (for billing routes)
 * - newcomers: false - Let through somebody who never belonged to an organization (for the onboarding)
 * - switching: false - Let through somebody who can't work in the selected organization but has another (to select it)
 * - endsSession: false - A public route that only signs out: nothing about the person is asked
 */

import { WorkOS } from '@workos-inc/node';
import { getCachedClaims } from '../auth/claimsCache.js';
import { areAllOff, getCurrentOrganization, getOrganizationContext } from '../session/organizationSession.js';
import { normalizeRole, isAdmin } from '../auth/roleNormalization.js';
import { isPlatformOwnerRole } from '../auth/assignableRoles.js';
import { isPlatformAdmin } from '../auth/platformAdmins.js';
import { hasLeft, isNewcomer } from '../onboarding/newcomers.js';
import { getUserPermissions } from '../auth/permissionService.js';
import { buildClearSessionCookies, forgetIdentity, getVerifiedUserId } from '../auth/sessionIdentity.js';
import { whyEnded } from '../auth/signIns.js';
import { organizationsOf } from '../organization/organizationsOf.js';
import prisma from '../prisma.js';
import { endSessionAtService } from '../signup/provenAddress.js';
import {
  NoOrganizationError,
  OrganizationAccessDeniedError,
  AdminRequiredError,
  UnauthorizedError,
  AccountInactiveError,
  OrganizationInactiveError,
  ServiceUnavailableError,
  AppError,
  errorHandler
} from '../errors/index.js';
import { logFailure } from '../errors/errorLog.js';

const workos = new WorkOS(process.env.WORKOS_API_KEY);

/**
 * Organization scope middleware options
 * @typedef {Object} OrgScopeOptions
 * @property {boolean} requireOrg - Require organization to be selected (default: true)
 * @property {boolean} requireAdmin - Require admin role (default: false)
 * @property {boolean} allowPublic - Allow access without authentication (default: false)
 */

/** Without this the next sign-in would need no password. Nothing to end after a sign-up: our own code signed them in */
const endThere = async ({ sessionId }) => !sessionId || endSessionAtService(sessionId);

const signedOut = (res) => {
  res.setHeader('Set-Cookie', buildClearSessionCookies());
  return new UnauthorizedError('You were signed out. Please sign in again.');
};

/**
 * Middleware to enforce organization scoping on API routes
 *
 * @param {Function} handler - API route handler
 * @param {OrgScopeOptions} options - Middleware options
 * @returns {Function} Wrapped handler with org context
 */
export function withOrgScope(handler, options = {}) {
  const {
    requireOrg = true,
    requireAdmin = false,
    allowPublic = false,
    skipSubscriptionCheck = false,
    newcomers = false,
    switching = false,
    endsSession = false
  } = options;

  return async (req, res) => {
    try {
      // ============================================
      // 1. Authentication Check
      // ============================================
      // From the verified session only (set by the session check in createHandler)
      const workosUserId = getVerifiedUserId(req);

      if (req.overSession) {
        const hasEnded = await endThere(req.overSession);
        res.setHeader('Set-Cookie', buildClearSessionCookies());
        // Who signs out is sent there then, as with a sign-in that is not over
        if (endsSession && !hasEnded) req.cookies.workos_session_id = req.overSession.sessionId;
      }

      if (!allowPublic && !workosUserId) {
        throw new UnauthorizedError('Authentication required');
      }

      if (allowPublic && (!workosUserId || endsSession)) {
        // Public route, no org context needed. And who signs out needs no record: it works whatever state the
        // person is in, and also while nothing can be read. The session it ends is the verified one, their own
        return await handler(req, res);
      }

      // ============================================
      // 1.5 Check the Person's Record
      // ============================================
      // Nobody gets a session without a record, also not a newcomer. So who has none was deleted since
      const dbUser = await prisma.user.findUnique({
        where: { workos_user_id: workosUserId },
        select: { id: true, isActive: true, sub_organizationId: true, info: true }
      });

      // A public route looks at no organization below, so the times of theirs are asked here
      const ended = dbUser && whyEnded(req.auth, dbUser, allowPublic ? await organizationsOf(prisma, dbUser.id) : []);
      const hasEndedAtService = ended === 'time' && await endThere(req.auth);

      if (allowPublic && (!dbUser || ended)) {
        // A public route goes on as for a visitor
        res.setHeader('Set-Cookie', buildClearSessionCookies());
        forgetIdentity(req, hasEndedAtService);
        return await handler(req, res);
      }

      if (!dbUser || dbUser.isActive === false) {
        // Clear auth cookies
        res.setHeader('Set-Cookie', buildClearSessionCookies());
        throw new AccountInactiveError('Your account has been deactivated');
      }

      if (ended) throw signedOut(res);

      // ============================================
      // 2. Get User Claims (Two-Tier Cache)
      // ============================================
      let claims;
      try {
        claims = await getCachedClaims(req, workos);
      } catch (error) {
        if (!allowPublic) throw error;
        // A public route doesn't need them. The session stays as it is
        logFailure('Memberships could not be read:', error, req);
        return await handler(req, res);
      }

      if (!claims) {
        if (allowPublic) {
          // Public route with stale/invalid session — clear cookies and proceed
          res.setHeader('Set-Cookie', buildClearSessionCookies());
          return await handler(req, res);
        }
        throw new UnauthorizedError('Invalid or expired session');
      }

      if (allowPublic) {
        // No organization is needed, so its state can't stand in the way of signing out
        return await handler(req, res);
      }

      if (!claims.organizations || claims.organizations.length === 0) {
        if (newcomers && await isNewcomer(prisma, workosUserId)) {
          req.orgContext = null;
          req.isNewcomer = true;
          return await handler(req, res);
        }
        if (!isPlatformAdmin(workosUserId) && await hasLeft(prisma, workosUserId)) {
          res.setHeader('Set-Cookie', buildClearSessionCookies());
          throw new AccountInactiveError();
        }
        throw new OrganizationAccessDeniedError('No organization membership found');
      }

      // ============================================
      // 3. Get Current Organization from Cookie
      // ============================================
      const currentOrgId = await getCurrentOrganization(req);

      if (requireOrg && !currentOrgId) {
        throw new NoOrganizationError('No organization selected');
      }

      // ============================================
      // 4. Validate Organization Membership and State
      // ============================================
      const orgContext = currentOrgId ? await getOrganizationContext(currentOrgId, dbUser.id) : null;

      // Check user has access to this organization
      const userOrg = orgContext && claims.organizations.find(
        org => org.workos_org_id === orgContext.workosOrgId
      );

      // An organization can have shorter times than the ones above, also while none of theirs is selected
      if (whyEnded(req.auth, dbUser, userOrg ? orgContext.ofPerson : await organizationsOf(prisma, dbUser.id))) {
        await endThere(req.auth);
        throw signedOut(res);
      }

      let refusal = null;
      if (currentOrgId && !orgContext) {
        refusal = new NoOrganizationError('Selected organization not found');
      } else if (currentOrgId && !userOrg) {
        refusal = new OrganizationAccessDeniedError('You do not have access to this organization');
      } else if (orgContext?.isOff && !isPlatformAdmin(workosUserId)) {
        refusal = new OrganizationInactiveError();
      }

      // Without an organization to work in, the state of all of the person's counts
      if ((!currentOrgId || refusal) && !isPlatformAdmin(workosUserId) && await areAllOff(claims)) {
        res.setHeader('Set-Cookie', buildClearSessionCookies());
        throw new OrganizationInactiveError();
      }

      if (refusal && !switching) {
        throw refusal;
      }

      if (!currentOrgId || refusal) {
        // Optional org, proceed without context
        req.orgContext = null;
        return await handler(req, res);
      }

      // ============================================
      // 4.5 Check Subscription Status
      // ============================================
      // The platform owner is never locked out by an org's billing state. Read at the same time as the
      // permissions of the app role (Level 2-4, with organization overrides), so that nobody waits twice
      const isCheckingSubscription = !skipSubscriptionCheck && !isPlatformOwnerRole(userOrg.role);
      const { getOrgSubscription } = isCheckingSubscription ? await import('../features/subscriptionService.js') : {};
      const [orgSubscription, permissionData] = await Promise.all([
        isCheckingSubscription ? getOrgSubscription(currentOrgId) : null,
        getUserPermissions(claims.workos_user_id, orgContext.organizationId, userOrg.role)
      ]);
      if (['canceled', 'suspended'].includes(orgSubscription?.status)) {
        return res.status(403).json({
          error: 'Subscription inactive',
          code: 'SUBSCRIPTION_INACTIVE',
          message: 'Your organization\'s subscription is inactive. Please reactivate to continue.'
        });
      }

      // ============================================
      // 5. Build Organization Context
      // ============================================
      const normalizedUserRole = normalizeRole(userOrg.role);
      const isUserAdmin = isAdmin(userOrg.role);

      req.orgContext = {
        // Organization IDs
        organizationId: orgContext.organizationId,
        workosOrgId: orgContext.workosOrgId,
        title: orgContext.title,
        subOrganizationIds: orgContext.subOrganizationIds || [],
        selectedSubOrganizationId: dbUser.sub_organizationId,

        // User role (WorkOS)
        role: userOrg.role, // Original WorkOS role
        normalizedRole: normalizedUserRole, // 'admin' or 'user'
        isAdmin: isUserAdmin,

        // App role (Database - Level 2-4)
        appRole: permissionData.appRole,
        hierarchyLevel: permissionData.hierarchyLevel,
        isAppAdmin: permissionData.isAppAdmin,
        isClientAdmin: permissionData.isClientAdmin,

        // Permissions of the role as it is now, never the ones a session was started with
        permissions: permissionData.permissions || [],

        // User info
        userId: claims.workos_user_id,
        email: claims.email,

        // Full claims (for advanced use)
        claims
      };

      // ============================================
      // 6. Admin Role Check (if required)
      // ============================================
      if (requireAdmin && !isUserAdmin) {
        throw new AdminRequiredError('Administrator privileges required for this action');
      }

      // ============================================
      // 7. Call Handler with Context
      // ============================================
      return await handler(req, res);

    } catch (error) {
      // Only the checks end here: a route answers for its own failures. Either they said no, or they got no answer
      if (error instanceof AppError) return errorHandler(error, req, res);
      logFailure('The session could not be checked:', error, req);
      return errorHandler(new ServiceUnavailableError(), req, res);
    }
  };
}

/**
 * Shortcut for routes that require admin role
 * @param {Function} handler - API route handler
 * @returns {Function} Wrapped handler requiring admin
 */
export function withAdminScope(handler) {
  return withOrgScope(handler, { requireAdmin: true });
}

/**
 * Shortcut for admin routes that skip subscription status check (e.g. billing/checkout routes)
 * @param {Function} handler - API route handler
 * @returns {Function} Wrapped handler requiring admin, skipping subscription check
 */
export function withAdminScopeSkipSubCheck(handler) {
  return withOrgScope(handler, { requireAdmin: true, skipSubscriptionCheck: true });
}

/**
 * Shortcut for routes that work without a selected org. The person belongs to one, or is a newcomer
 * where the route takes those.
 * @param {Function} handler - API route handler
 * @param {Object} [options]
 * @param {boolean} [options.newcomers=false] - Also somebody who never belonged to an org
 * @param {boolean} [options.switching=false] - Also somebody who can't work in the selected org but has another
 * @returns {Function} Wrapped handler with optional org
 */
export function withOptionalOrgScope(handler, { newcomers = false, switching = false } = {}) {
  return withOrgScope(handler, { requireOrg: false, skipSubscriptionCheck: true, newcomers, switching });
}

/**
 * Shortcut for public routes (no auth required)
 * @param {Function} handler - API route handler
 * @param {Object} [options]
 * @param {boolean} [options.endsSession=false] - The route only signs out: nothing about the person is asked
 * @returns {Function} Wrapped handler allowing public access
 */
export function withPublicScope(handler, { endsSession = false } = {}) {
  return withOrgScope(handler, { allowPublic: true, requireOrg: false, endsSession });
}

/**
 * Export middleware functions
 */
export default {
  withOrgScope,
  withAdminScope,
  withAdminScopeSkipSubCheck,
  withOptionalOrgScope,
  withPublicScope
};
