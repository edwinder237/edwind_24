/**
 * ============================================
 * GET /api/search/global
 * ============================================
 *
 * Global search across projects, courses, curriculums, and participants.
 * Returns results grouped by type, limited to 5 per category.
 *
 * Query parameters:
 * - q: Search query (required, min 2 chars)
 *
 * Response:
 * {
 *   success: true,
 *   results: {
 *     projects: [...],
 *     courses: [...],
 *     curriculums: [...],
 *     participants: [...]
 *   },
 *   totalCount: number
 * }
 */

import { text } from '../../../lib/api/accepts.js';
import { createHandler } from '../../../lib/api/createHandler';
import { holds } from '../../../lib/prisma/typedText.js';

const RESULTS_PER_TYPE = 5;

export default createHandler({
  scope: 'org',
  accepts: { GET: { query: { q: text('The search') } } },
  GET: async (req, res) => {
    const { orgContext } = req;
    const { q: query } = req.query;

    // Validate organization context for multi-tenancy
    if (!orgContext || !orgContext.subOrganizationIds || orgContext.subOrganizationIds.length === 0) {
      return res.status(403).json({
        error: 'No organization access',
        message: 'User does not have access to any sub-organizations'
      });
    }

    // Validate query
    if (query.trim().length < 2) {
      return res.status(400).json({
        error: 'Search query must be at least 2 characters'
      });
    }

    const searchTerm = query.trim();
    // Run all searches in parallel for performance
    // MULTI-TENANCY: req.db keeps each query to the signed-in organization
    const [projects, courses, curriculums, participants] = await Promise.all([
      // Search Projects
      req.db.projects.findMany({
        where: {
          OR: [
            { title: holds(searchTerm) },
            { summary: holds(searchTerm) }
          ]
        },
        select: {
          id: true,
          title: true,
          summary: true,
          projectStatus: true,
          startDate: true
        },
        take: RESULTS_PER_TYPE,
        orderBy: { createdAt: 'desc' }
      }),

      // Search Courses
      req.db.courses.findMany({
        where: {
          isActive: true,
          OR: [
            { title: holds(searchTerm) },
            { summary: holds(searchTerm) },
            { code: holds(searchTerm) }
          ]
        },
        select: {
          id: true,
          title: true,
          summary: true,
          code: true,
          courseStatus: true
        },
        take: RESULTS_PER_TYPE,
        orderBy: { createdAt: 'desc' }
      }),

      // Search Curriculums
      req.db.curriculums.findMany({
        where: {
          OR: [
            { title: holds(searchTerm) },
            { description: holds(searchTerm) }
          ]
        },
        select: {
          id: true,
          title: true,
          description: true,
          isDefault: true
        },
        take: RESULTS_PER_TYPE,
        orderBy: { createdAt: 'desc' }
      }),

      // Search Participants
      // Supports full name search by splitting terms and matching each part against firstName OR lastName
      (async () => {
        const searchParts = searchTerm.split(/\s+/).filter(part => part.length > 0);

        // Build WHERE clause - if multiple words, ALL must match (firstName or lastName)
        // e.g., "marc nelson" → firstName contains "marc" AND lastName contains "nelson" (or vice versa)
        let participantWhere;

        if (searchParts.length > 1) {
          // Multi-word search: each part must match firstName OR lastName
          participantWhere = {
            AND: searchParts.map(part => ({
              OR: [
                { firstName: holds(part) },
                { lastName: holds(part) }
              ]
            }))
          };
        } else {
          // Single word: match firstName, lastName, or email
          participantWhere = {
            OR: [
              { firstName: holds(searchTerm) },
              { lastName: holds(searchTerm) },
              { email: holds(searchTerm) }
            ]
          };
        }

        return req.db.participants.findMany({
          where: participantWhere,
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            participantStatus: true
          },
          take: RESULTS_PER_TYPE,
          orderBy: { createdAt: 'desc' }
        });
      })()
    ]);

    // Format results with type indicators
    const formattedResults = {
      projects: projects.map(p => ({
        ...p,
        type: 'project',
        url: `/projects/${p.id}`
      })),
      courses: courses.map(c => ({
        ...c,
        type: 'course',
        url: `/courses/${c.id}`
      })),
      curriculums: curriculums.map(c => ({
        ...c,
        type: 'curriculum',
        url: `/curriculums/${c.id}`
      })),
      participants: participants.map(p => ({
        ...p,
        type: 'participant',
        displayName: `${p.firstName} ${p.lastName}`,
        url: `/project-manager/participants/${p.id}`
      }))
    };

    const totalCount =
      formattedResults.projects.length +
      formattedResults.courses.length +
      formattedResults.curriculums.length +
      formattedResults.participants.length;

    return res.status(200).json({
      success: true,
      results: formattedResults,
      totalCount,
      query: searchTerm
    });
  }
});
