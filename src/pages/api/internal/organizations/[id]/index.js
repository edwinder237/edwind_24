/**
 * GET /api/internal/organizations/[id]  — Full org details (Owner only)
 * DELETE /api/internal/organizations/[id] — Hard delete (Owner only)
 */

import { createHandler } from '../../../../../lib/api/createHandler';
import { isOwnOrganization } from '../../../../../lib/middleware/withPlatformScope';
import prisma from '../../../../../lib/prisma';
import { WorkOS } from '@workos-inc/node';
import { getStripe, cancelSubscription as cancelStripeSubscription } from '../../../../../lib/stripe/stripeService';
import { invalidateSubscriptionCache } from '../../../../../lib/features/subscriptionService';
import { logFailure } from '../../../../../lib/errors/errorLog.js';
import { invalidateClaimsCache } from '../../../../../lib/auth/claimsCache.js';
import { isPlatformAdmin } from '../../../../../lib/auth/platformAdmins.js';
import { changeOrganization } from '../../../../../lib/organization/changeOrganization.js';
import { leaveOrganization, peopleOf } from '../../../../../lib/organization/organizationPeople.js';

const workos = new WorkOS(process.env.WORKOS_API_KEY);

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
              }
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
          sub_organization: { select: { id: true, title: true } }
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
        const wUser = await workos.userManagement.getUser(wuid);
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
      subscription: {
        select: { stripeSubscriptionId: true, stripeCustomerId: true, status: true }
      },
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

  // 1. Cancel Stripe subscription
  if (org.subscription?.stripeSubscriptionId && org.subscription.status !== 'canceled') {
    try {
      await cancelStripeSubscription({
        stripeSubscriptionId: org.subscription.stripeSubscriptionId,
        immediately: true
      });
    } catch (stripeError) {
      logFailure('Failed to cancel Stripe subscription:', stripeError, req);
    }
  }

  // 2. Delete Stripe customer
  if (org.subscription?.stripeCustomerId) {
    try {
      const stripe = getStripe();
      await stripe.customers.del(org.subscription.stripeCustomerId);
    } catch (stripeError) {
      logFailure('Failed to delete Stripe customer:', stripeError, req);
    }
  }

  // 3. Delete its people from WorkOS and DB. Who stays only leaves this organization
  const people = await peopleOf(prisma, orgId);
  let deletedMembers = 0;
  for (const { person, whenDeleted } of people) {
    // Resolve WorkOS user ID (fall back to email lookup if not in DB)
    let workosUserId = person.workos_user_id;
    if (whenDeleted === null && !workosUserId && person.email) {
      try {
        const workosUsers = await workos.userManagement.listUsers({ email: person.email });
        workosUserId = workosUsers.data?.[0]?.id;
      } catch (lookupError) {
        logFailure('WorkOS user lookup by email failed:', lookupError, req);
      }
    }

    if (whenDeleted !== null || isPlatformAdmin(workosUserId)) {
      try {
        await leaveOrganization(prisma, person.id, orgId);
      } catch (leaveError) {
        logFailure('Failed to end a membership in a deleted organization:', leaveError, req);
      }
      if (workosUserId) await invalidateClaimsCache(workosUserId);
      continue;
    }

    deletedMembers += 1;
    if (workosUserId) {
      try {
        await workos.userManagement.deleteUser(workosUserId);
      } catch (deleteError) {
        logFailure('Failed to delete WorkOS user:', deleteError, req);
      }
    }

    // Delete user from DB
    try {
      await prisma.user.delete({ where: { id: person.id } });
    } catch (deleteError) {
      logFailure('Failed to delete DB user:', deleteError, req);
    }
  }

  // 4. Delete WorkOS organization
  if (org.workos_org_id) {
    try {
      await workos.organizations.deleteOrganization(org.workos_org_id);
    } catch (workosError) {
      logFailure('Failed to delete WorkOS organization:', workosError, req);
    }
  }

  // 5. Delete DB organization (cascade handles the entire tree)
  await prisma.organizations.delete({
    where: { id: orgId }
  });

  // 6. Cleanup
  invalidateSubscriptionCache(orgId);

  return res.status(200).json({
    success: true,
    message: `Organization "${org.title}" permanently deleted`,
    deleted: {
      members: deletedMembers,
      stayed: people.length - deletedMembers,
      subOrganizations: org._count.sub_organizations
    }
  });
}

export default createHandler({
  scope: 'platform',
  GET: handleGet,
  DELETE: handleDelete
});
