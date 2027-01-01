/**
 * GET /api/internal/organizations/[id]  — Full org details (Owner only)
 * DELETE /api/internal/organizations/[id] — Hard delete (Owner only)
 */

import { createHandler } from '../../../../../lib/api/createHandler';
import { optional, text } from '../../../../../lib/api/accepts.js';
import { isOwnOrganization } from '../../../../../lib/middleware/withPlatformScope';
import prisma from '../../../../../lib/prisma';
import { getStripe } from '../../../../../lib/stripe/stripeService';
import { organizationSyncWithin } from '../../../../../lib/stripe/webhookHandlers.js';
import { invalidateSubscriptionCache } from '../../../../../lib/features/subscriptionService';
import { logFailure } from '../../../../../lib/errors/errorLog.js';
import { invalidateClaimsCache } from '../../../../../lib/auth/claimsCache.js';
import { accountOf, deleteAccount, deleteSignInOrganization } from '../../../../../lib/users/signInAccount.js';
import { isPlatformAdmin } from '../../../../../lib/auth/platformAdmins.js';
import { changeOrganization } from '../../../../../lib/organization/changeOrganization.js';
import { MEMBERSHIPS, leaveOrganization, peopleOf, whenRemoved } from '../../../../../lib/organization/organizationPeople.js';
import { signInService } from '../../../../../lib/auth/signInService.js';

// All calls to Stripe together; what is not done by then stops the deletion, and it can be repeated
const STRIPE_BUDGET_MS = 8000;

// ── GET — Full organization details ──
async function handleGet(req, res) {
  const { id: orgId } = req.query;

  const org = await prisma.organizations.findUnique({
    where: { id: orgId },
    include: {
      subscription: {
        include: {
          plan: true,
          history: {
            orderBy: { changedAt: 'desc' },
            take: 20
          }
        }
      },
      organization_memberships: {
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              firstName: true,
              lastName: true,
              isActive: true,
              workos_user_id: true,
              createdAt: true,
              sub_organization: {
                select: { id: true, title: true }
              },
              organization_memberships: MEMBERSHIPS
            }
          }
        }
      },
      sub_organizations: {
        select: {
          id: true,
          title: true,
          _count: {
            select: {
              projects: true,
              users: true,
              instructors: true,
              courses: true
            }
          }
        }
      },
      _count: {
        select: {
          organization_memberships: true,
          sub_organizations: true
        }
      }
    }
  });

  if (!org) {
    return res.status(404).json({ error: 'Organization not found' });
  }

  // Aggregate sub-org stats
  const totalProjects = org.sub_organizations.reduce((acc, so) => acc + (so._count?.projects || 0), 0);
  const totalInstructors = org.sub_organizations.reduce((acc, so) => acc + (so._count?.instructors || 0), 0);
  const totalCourses = org.sub_organizations.reduce((acc, so) => acc + (so._count?.courses || 0), 0);

  // Get all users linked to this org's sub-orgs (includes users without org memberships)
  const subOrgIds = org.sub_organizations.map(so => so.id);
  const subOrgUsers = subOrgIds.length > 0
    ? await prisma.user.findMany({
        where: { sub_organizationId: { in: subOrgIds } },
        select: {
          id: true,
          name: true,
          email: true,
          firstName: true,
          lastName: true,
          isActive: true,
          workos_user_id: true,
          createdAt: true,
          sub_organization: { select: { id: true, title: true } },
          organization_memberships: MEMBERSHIPS
        }
      })
    : [];

  // Collect all WorkOS user IDs to fetch lastSignInAt in parallel
  const allWorkosUserIds = new Set();
  for (const m of org.organization_memberships) {
    if (m.user?.workos_user_id) allWorkosUserIds.add(m.user.workos_user_id);
  }
  for (const u of subOrgUsers) {
    if (u.workos_user_id) allWorkosUserIds.add(u.workos_user_id);
  }

  // Fetch lastSignInAt from WorkOS for all users in parallel
  const lastSignInMap = {};
  await Promise.all(
    [...allWorkosUserIds].map(async (wuid) => {
      try {
        const wUser = await signInService().userManagement.getUser(wuid);
        lastSignInMap[wuid] = wUser.lastSignInAt || null;
      } catch {
        lastSignInMap[wuid] = null;
      }
    })
  );

  // Who a deactivation doesn't switch off
  const staying = new Set((await peopleOf(prisma, orgId)).filter(({ whenOff }) => whenOff !== null).map(({ person }) => person.id));

  // Build members from org_memberships
  const membershipUserIds = new Set();
  const members = org.organization_memberships.map(m => {
    if (m.user?.id) membershipUserIds.add(m.user.id);
    return {
      id: m.user?.id,
      name: m.user?.name,
      email: m.user?.email,
      firstName: m.user?.firstName,
      lastName: m.user?.lastName,
      isActive: m.user?.isActive,
      workosUserId: m.user?.workos_user_id,
      role: m.workos_role,
      status: m.status,
      staysOn: staying.has(m.user?.id),
      whenRemoved: m.user ? whenRemoved(m.user, orgId) : null,
      createdAt: m.user?.createdAt,
      lastSignInAt: m.user?.workos_user_id ? lastSignInMap[m.user.workos_user_id] : null,
      subOrganization: m.user?.sub_organization
        ? { id: m.user.sub_organization.id, title: m.user.sub_organization.title }
        : null
    };
  });

  // Add sub-org users that don't have an org membership (e.g. invited/pending users)
  for (const u of subOrgUsers) {
    if (!membershipUserIds.has(u.id)) {
      members.push({
        id: u.id,
        name: u.name,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        isActive: u.isActive,
        workosUserId: u.workos_user_id,
        role: null,
        status: 'no_membership',
        whenRemoved: whenRemoved(u, orgId),
        createdAt: u.createdAt,
        lastSignInAt: u.workos_user_id ? lastSignInMap[u.workos_user_id] : null,
        subOrganization: u.sub_organization
          ? { id: u.sub_organization.id, title: u.sub_organization.title }
          : null
      });
    }
  }

  // Format sub-orgs
  const subOrganizations = org.sub_organizations.map(so => ({
    id: so.id,
    title: so.title,
    stats: {
      projects: so._count?.projects || 0,
      users: so._count?.users || 0,
      instructors: so._count?.instructors || 0,
      courses: so._count?.courses || 0
    }
  }));

  // Format subscription
  let subscription = null;
  if (org.subscription) {
    subscription = {
      id: org.subscription.id,
      planId: org.subscription.planId,
      planName: org.subscription.plan?.name,
      status: org.subscription.status,
      stripeSubscriptionId: org.subscription.stripeSubscriptionId || null,
      stripeCustomerId: org.subscription.stripeCustomerId || null,
      trialStart: org.subscription.trialStart,
      trialEnd: org.subscription.trialEnd,
      currentPeriodStart: org.subscription.currentPeriodStart,
      currentPeriodEnd: org.subscription.currentPeriodEnd,
      canceledAt: org.subscription.canceledAt,
      createdAt: org.subscription.createdAt,
      history: org.subscription.history || []
    };
  }

  // Fetch invoices from Stripe if customer ID exists
  let invoices = [];
  if (org.subscription?.stripeCustomerId) {
    try {
      const stripe = getStripe();
      const stripeInvoices = await stripe.invoices.list({
        customer: org.subscription.stripeCustomerId,
        limit: 50
      });

      invoices = stripeInvoices.data.map(invoice => ({
        id: invoice.id,
        number: invoice.number,
        status: invoice.status,
        amount: invoice.amount_paid / 100,
        currency: (invoice.currency || 'usd').toUpperCase(),
        description: invoice.lines?.data?.[0]?.description || 'Subscription',
        created: new Date(invoice.created * 1000).toISOString(),
        paidAt: invoice.status_transitions?.paid_at
          ? new Date(invoice.status_transitions.paid_at * 1000).toISOString()
          : null,
        invoicePdf: invoice.invoice_pdf,
        hostedInvoiceUrl: invoice.hosted_invoice_url
      }));
    } catch (stripeErr) {
      logFailure('Error fetching Stripe invoices for org:', stripeErr, req);
    }
  }

  return res.status(200).json({
    id: org.id,
    title: org.title,
    description: org.description,
    workosOrgId: org.workos_org_id,
    status: org.status || 'active',
    type: org.type,
    logoUrl: org.logo_url,
    createdAt: org.createdAt,
    info: org.info,
    subscription,
    members,
    subOrganizations,
    invoices,
    stats: {
      members: members.length,
      subOrganizations: org._count.sub_organizations,
      projects: totalProjects,
      users: members.length,
      instructors: totalInstructors,
      courses: totalCourses
    }
  });
}

// ── DELETE — Hard delete organization ──
async function handleDelete(req, res) {
  const { id: orgId } = req.query;
  const { confirmTitle } = req.body;

  const org = await prisma.organizations.findUnique({
    where: { id: orgId },
    include: {
      _count: { select: { sub_organizations: true } }
    }
  });

  if (!org) {
    return res.status(404).json({ error: 'Organization not found' });
  }

  // Prevent a platform admin from deleting an organization they belong to
  if (await isOwnOrganization(req, orgId)) {
    return res.status(400).json({ error: 'Cannot delete your own organization' });
  }

  // Safety: require typing org name to confirm
  if (!confirmTitle || confirmTitle !== org.title) {
    return res.status(400).json({
      error: 'Confirmation required',
      message: `You must type the organization name "${org.title}" to confirm deletion`
    });
  }

  // Close it first, and note that it is being deleted: nothing is attached to it any more, and
  // another deletion at the same moment doesn't keep its people for it
  const isClosed = await changeOrganization(prisma, { id: orgId }, ({ info }) => ({
    status: 'inactive',
    info: { ...info, deletionStartedAt: info.deletionStartedAt ?? new Date().toISOString() }
  }));
  if (!isClosed) {
    return res.status(404).json({ error: 'Organization not found' });
  }
  invalidateSubscriptionCache(orgId);

  // From here on every step can be repeated, and one that fails stops the deletion: without the
  // organization nobody would see what was left
  const stopped = (what) => res.status(502).json({ error: `${what} The organization is switched off and not deleted yet. Please try again.` });

  // 1. End everything at Stripe that could still charge
  let atStripe;
  try {
    atStripe = await organizationSyncWithin(STRIPE_BUDGET_MS).endForDeletion(orgId, { changedBy: req.platformAdmin.userId, changedByRole: 'owner' });
  } catch (stripeError) {
    logFailure('⚠️ Ending the billing of an organization that is being deleted failed:', stripeError, req);
    return stopped(stripeError.name === 'NothingKnownError'
      ? 'Stripe does not know its customer, so it may still be charged. Check the Stripe key.'
      : 'Its billing could not be ended at Stripe, so it may still be charged.');
  }

  // 2. Delete its people from WorkOS and DB. Who stays only leaves this organization
  const people = await peopleOf(prisma, orgId);
  let deletedMembers = 0;
  let failed = 0;
  for (const { person } of people) {
    try {
      // Looked at again right before: they can have joined or left another organization since
      const [now] = await peopleOf(prisma, orgId, person.id);
      if (!now) continue;
      const accountId = await accountOf(signInService(), now.person);
      if (now.whenDeleted !== null || isPlatformAdmin(accountId)) {
        await leaveOrganization(prisma, person.id, orgId);
        if (accountId) await invalidateClaimsCache(accountId);
      } else {
        await deleteAccount(signInService(), accountId);
        // Not an error when another deletion got there first
        await prisma.user.deleteMany({ where: { id: person.id } });
        deletedMembers += 1;
      }
    } catch (error) {
      failed += 1;
      logFailure('A person of an organization that is being deleted was not removed:', error, req);
    }
  }
  if (failed > 0) {
    return stopped(`${failed} of ${people.length} people could not be removed.`);
  }

  // 3. Delete WorkOS organization
  try {
    await deleteSignInOrganization(signInService(), org.workos_org_id);
  } catch (workosError) {
    logFailure('Failed to delete WorkOS organization:', workosError, req);
    return stopped('It could not be deleted at the sign-in service.');
  }

  // 4. Delete DB organization (cascade handles the entire tree)
  await prisma.organizations.delete({
    where: { id: orgId }
  });

  // 5. Cleanup
  invalidateSubscriptionCache(orgId);

  const { isSubscriptionKept, isCustomerKept, otherCustomers } = atStripe;
  const kept = [
    isSubscriptionKept && 'the subscription stored for it, marked as another organization\'s or another environment\'s',
    isCustomerKept && 'its customer, because it is not marked as this organization\'s or somebody else has a subscription on it',
    otherCustomers > 0 && `${otherCustomers} other ${otherCustomers === 1 ? 'customer' : 'customers'} made for it`
  ].filter(Boolean);

  return res.status(200).json({
    success: true,
    message: `Organization "${org.title}" permanently deleted`,
    deleted: {
      members: deletedMembers,
      stayed: people.length - deletedMembers,
      subOrganizations: org._count.sub_organizations
    },
    ...(kept.length > 0 && { warning: `Its own subscriptions have ended. Kept at Stripe: ${kept.join('; ')}.` })
  });
}

export default createHandler({
  scope: 'platform',
  accepts: {
    GET: { query: { id: text('The organization\'s number') } },
    DELETE: { query: { id: text('The organization\'s number') }, body: { confirmTitle: optional(text('The name of the organization')) } }
  },
  GET: handleGet,
  DELETE: handleDelete
});
