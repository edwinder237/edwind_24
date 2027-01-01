/**
 * Who a batch email goes to, and what it may say about the project.
 *
 * The request names participants by id. Their addresses, names and stored
 * details are read from the database, for the signed-in organization only,
 * and when a project is named, only for people enrolled in it.
 * The project, when the request names one, is looked up the same way, and the
 * reply address comes from the project's own instructors.
 *
 * The database is passed in, so the unit tests run without one.
 */

import { id, listOf, optional, recordOf, text } from '../api/accepts.js';
import { cleanEmail } from '../email/validators.js';
import { ownContent } from '../prisma/tenancy.js';
import { findOwnParticipants, findOwnProject, MAX_PEOPLE_PER_REQUEST, ownSubOrganizationIds, participantIdsFrom, shortText, toRecordId } from './ownProject.js';

/** What a request says about whom it writes to (lib/api/accepts.js): the rows that were chosen in the table, and their project */
export const WHO_GETS_IT = {
  participants: listOf('The list of people', recordOf('a person', {
    id: optional(id('the number of the row')),
    participant: recordOf('the person', { id: text('the person\'s number', { max: 64 }) }),
  }), { max: MAX_PEOPLE_PER_REQUEST }),
  projectId: optional(id('The project\'s number')),
  projectName: optional(text('The name of the project')),
};

const PARTICIPANT_FIELDS = {
  id: true,
  email: true,
  firstName: true,
  lastName: true
};

const TOOL_ACCESS_FIELDS = {
  tool: true,
  toolType: true,
  toolUrl: true,
  toolDescription: true,
  username: true,
  accessCode: true
};

/**
 * A name that may go in front of an address in a From line.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function senderDisplayName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[<>"\\,;:\x00-\x1f\x7f\u0085\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return name ? name.slice(0, 80) : null;
}

/**
 * @param {Object} params
 * @param {Object} params.db - req.db
 * @param {Object} params.orgContext - Verified request context
 * @param {Object} params.body - Request body: participants, and optionally projectId and projectName
 * @param {boolean} [params.withToolAccesses] - Also read each person's active tool accesses
 * @returns {Promise<Object>} `{ error: { status, message } }`, or the people, the project and the organization
 */
export async function loadBatchEmailContext({ db, orgContext, body, withToolAccesses = false }) {
  const participantIds = participantIdsFrom(body?.participants);
  if (!participantIds) {
    return { error: { status: 400, message: 'Nobody was chosen' } };
  }

  // The id each screen row carries for the same person. It is only echoed back in the answer to
  // the screen, and only when it is a positive whole number; headers and logs use the person's own id.
  const rowIds = new Map();
  for (const item of body.participants) {
    if (item && typeof item === 'object' && item.participant && typeof item.participant === 'object') {
      const rowId = toRecordId(item.id);
      if (rowId) rowIds.set(String(item.participant.id), rowId);
    }
  }

  let project = null;
  let instructor = null;
  if (body?.projectId !== undefined && body?.projectId !== null && body?.projectId !== '') {
    project = await findOwnProject({
      db,
      orgContext,
      projectId: body.projectId,
      select: {
        id: true,
        title: true,
        sub_organizationId: true,
        project_instructors: {
          // Instructors of the signed-in organization only
          where: { instructor: ownContent(ownSubOrganizationIds(orgContext)) },
          orderBy: { createdAt: 'asc' },
          select: {
            instructorType: true,
            instructor: { select: { email: true, firstName: true, lastName: true } }
          }
        }
      }
    });
    if (!project) {
      return { error: { status: 404, message: 'Project not found' } };
    }

    const assigned = (project.project_instructors || []).filter(entry => entry.instructor?.email);
    // The main instructor, or else the first one assigned
    const chosen = assigned.find(entry => entry.instructorType === 'main') || assigned[0] || null;
    if (chosen) {
      instructor = {
        email: cleanEmail(chosen.instructor.email),
        name: `${chosen.instructor.firstName || ''} ${chosen.instructor.lastName || ''}`.trim() || null
      };
    }
  }

  // When the request names a project, only people enrolled in it (and not removed) get the email
  const people = await findOwnParticipants({
    db,
    orgContext,
    participantIds,
    enrolledInProjectId: project ? project.id : undefined,
    select: withToolAccesses
      ? { ...PARTICIPANT_FIELDS, toolAccesses: { where: { isActive: true }, select: TOOL_ACCESS_FIELDS } }
      : PARTICIPANT_FIELDS
  });

  // People of this organization who were named but are not, or no longer, in the named project:
  // they get no email, and are reported by name. Ids that are not this organization's people are
  // never looked at further, so they get neither a name nor a different answer.
  let notInProject = [];
  if (project && people.length < participantIds.length) {
    const found = new Set(people.map(person => person.id));
    notInProject = await findOwnParticipants({
      db,
      orgContext,
      participantIds: participantIds.filter(id => !found.has(id)),
      select: { id: true, firstName: true, lastName: true }
    });
  }

  // The organization itself, by its number in the verified context: req.db has only what belongs to a sub-organization
  const organization = await db.$raw.organizations.findUnique({
    where: { id: orgContext.organizationId },
    select: { logo_url: true, title: true }
  });

  return {
    people,
    notInProject,
    requestedCount: participantIds.length,
    rowIdFor: person => (rowIds.has(String(person.id)) ? rowIds.get(String(person.id)) : person.id),
    project,
    // The stored title when a project is named; otherwise the sender's text, shown as text
    projectName: project?.title || shortText(body?.projectName) || 'Training Project',
    instructor,
    organization: {
      logoUrl: organization?.logo_url || null,
      name: senderDisplayName(organization?.title)
    }
  };
}

/**
 * The stored tool accesses of one person that match the sender's selection.
 *
 * @param {Array} toolAccesses - The person's stored tool accesses
 * @param {unknown} selection - `[{ tool, toolType }]` from the request
 * @returns {Array}
 */
export function selectedToolAccesses(toolAccesses, selection) {
  if (!Array.isArray(toolAccesses) || !Array.isArray(selection)) return [];
  const wanted = selection.filter(item => item && typeof item === 'object' && typeof item.tool === 'string');
  // A stored access without a type is chosen by its name, and only by a selection that has no type
  // either: the screen sends no type, or its placeholder "Tool", for it
  const untyped = type => type === undefined || type === null || type === '' || type === 'Tool';
  return toolAccesses.filter(access =>
    wanted.some(item => item.tool === access.tool && (access.toolType ? item.toolType === access.toolType : untyped(item.toolType)))
  );
}
