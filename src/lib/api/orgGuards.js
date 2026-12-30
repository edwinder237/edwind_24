/**
 * Organization guards for routes, on the shared database client.
 *
 * A route that takes the id of a project, an event, a group, an enrolment, an
 * assessment or a recorded score from the request calls one of these FIRST and then works only with the
 * record it gets back. A record of another organization is simply not found
 * (404), exactly like one that does not exist.
 *
 *   const project = await requireProject(req, req.body.projectId);
 *   const events = await prisma.events.findMany({ where: { projectId: project.id } });
 *
 * See orgGuardsCore.js for what each guard checks.
 */

import prisma from '../prisma.js';
import { createOrgGuards } from './orgGuardsCore.js';

export const {
  requireProject,
  requireEvent,
  requireGroup,
  requireEnrollee,
  requireAssessment,
  requireScore,
  requireModuleOfEvent
} = createOrgGuards(prisma);
