/**
 * ============================================
 * GET /api/organization/get-organization
 * ============================================
 *
 * Returns the current organization with sub-organizations.
 * If organizationId query param provided, returns that specific org (if user has access).
 *
 * Query Params:
 * - organizationId (optional): Specific organization to fetch
 *
 * Response:
 * {
 *   success: true,
 *   organization: {
 *     id: "uuid",
 *     title: "Organization Name",
 *     description: "...",
 *     logo_url: "...",
 *     info: { address, phone, email, website },
 *     sub_organizations: [...]
 *   },
 *   statistics: { projects, instructors, participants }
 * }
 */

import prisma from '../../../lib/prisma';
import { createHandler } from '../../../lib/api/createHandler';
import { optional, text } from '../../../lib/api/accepts.js';
import { ORGANIZATION_SETTINGS_SELECT, toOrganizationSettings } from '../../../lib/organization/organizationSettings';

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { organizationId: optional(text('The organization\'s number')) } } },
  GET: async (req, res) => {

  const { organizationId } = req.query;
  const { orgContext } = req;

  // If specific organizationId requested
  if (organizationId) {
    // Check if user has access to this organization
    if (organizationId !== orgContext.organizationId) {
      // Return 404 to hide existence of other orgs
      return res.status(404).json({ error: 'Organization not found' });
    }
  }

  // Fetch the current organization: only the fields the settings screens read
  const organizationRow = await prisma.organizations.findUnique({
    where: { id: orgContext.organizationId },
    select: ORGANIZATION_SETTINGS_SELECT
  });
  const organization = toOrganizationSettings(organizationRow);

  if (!organization) {
    return res.status(404).json({ error: 'Organization not found' });
  }

  // Get all sub-organizations for this organization
  const subOrgs = await prisma.sub_organizations.findMany({
    where: {
      organizationId: orgContext.organizationId
    },
    select: {
      id: true,
      title: true,
      organizationId: true
    }
  });

  const [projectCount, instructorCount, participantCount] = await Promise.all([req.db.projects.count(), req.db.instructors.count(), req.db.participants.count()]);

  // Update the organization object to include all sub-organizations
  organization.sub_organizations = subOrgs;

  return res.status(200).json({
    success: true,
    organization,
    statistics: {
      projects: projectCount,
      instructors: instructorCount,
      participants: participantCount
    }
  });
  }
});
