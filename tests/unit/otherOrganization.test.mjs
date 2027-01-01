// Run with: node --test tests/unit/otherOrganization.test.mjs
// Every route behind sign-in, asked by an admin of one organization on a database of two.
//
// REQUESTS holds one normal request per route and method. It has to succeed and show nothing of the
// other organization. Then every id in it is swapped, one at a time and all together, for the same
// record of the other organization: that has to be refused and to change nothing.
// A new route fails the last test until it has a request here, or a test file of its own.
//
// The same requests also show what a route answers when the database fails: every call it makes
// fails once, and the answer may not repeat the database's own words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';
import https from 'node:https';
import { readFileSync, readdirSync } from 'node:fs';
import { register, syncBuiltinESMExports } from 'node:module';
import { makeRes } from '../helpers/stubDb.mjs';
import { made } from '../helpers/stubCreateHandler.mjs';
import { createSchemaDb, failingAt, linksOf, useAsSharedClient } from '../helpers/schemaDb.mjs';
import { twoOrganizations, twinOf, OWN_CONTEXT, SHIFT, DAY } from '../helpers/twoOrganizations.mjs';

register('../helpers/routeLoader.mjs', import.meta.url);
// Read when a service's client is made. None is real, and nothing leaves this machine:
for (const name of ['STRIPE_SECRET_KEY', 'WORKOS_API_KEY', 'WORKOS_CLIENT_ID', 'RESEND_API_KEY', 'GOOGLE_MAPS_API_KEY', 'GOOGLE_CALENDAR_CLIENT_ID', 'GOOGLE_CALENDAR_CLIENT_SECRET', 'GOOGLE_CALENDAR_REDIRECT_URI', 'MICROSOFT_CALENDAR_CLIENT_ID', 'MICROSOFT_CALENDAR_CLIENT_SECRET', 'MICROSOFT_CALENDAR_REDIRECT_URI']) process.env[name] = 'made_up';
process.env.CALENDAR_TOKEN_ENCRYPTION_KEY = '0'.repeat(64);
process.env.WORKOS_COOKIE_PASSWORD = 'made up, for the cookie with the chosen organization';
const refuse = (request) => { current.getStore()?.outside.push(JSON.stringify(request ?? null)); throw new Error('no test reaches the network'); };
globalThis.fetch = async (...request) => {
  // Some routes first ask the sign-in service who the signed-in person is
  if (String(request[0]?.url ?? request[0]).endsWith(`/users/${OWN_CONTEXT.userId}`)) return Response.json({ object: 'user', id: OWN_CONTEXT.userId, email: 'own-user@example.test' });
  return refuse(request);
};
// Two caches of the app clean up on a timer, which would keep this file running after its last test
const { setInterval, setTimeout } = globalThis;
globalThis.setInterval = (...timer) => setInterval(...timer).unref();
// The pauses between two emails and between two tries of an outside service, a hundred times shorter
globalThis.setTimeout = (work, pause, ...rest) => setTimeout(work, pause / 100, ...rest);
http.request = refuse; https.request = refuse;
syncBuiltinESMExports();

const LINK = 'https://example.test/x';
const NEXT_DAY = '2027-01-06';
const NEW_EVENT = { title: 'N', allDay: false, start: DAY, end: DAY };

/**
 * 'METHOD path': the request, or [the request, options].
 *   unused: ids that are not read, or only narrow a list. Swapped, they give a normal answer, without the other organization.
 *   names: filters that are not ids, left out together with the ids in "unused" when an older link is followed.
 *   left: ids the route can read, but that are not asked about here.
 *   outside: the request is accepted and then reaches for an outside service, which is where a test stops.
 */
const REQUESTS = {
  'GET admin/permissions/index': {},
  'GET admin/roles/[id]/permissions': { id: '1' },
  'PUT admin/roles/[id]/permissions': { id: '1', permissionId: 1, isEnabled: true },
  'GET admin/roles/index': {},
  'GET admin/users/[id]/app-role': { id: 'own-user-2' },
  'PUT admin/users/[id]/app-role': { id: 'own-user-2', roleId: 1 },
  'GET admin/users/[id]/index': { id: 'own-user-2' },
  'PUT admin/users/[id]/index': { id: 'own-user-2', firstName: 'X', sub_organizationId: 1002 },
  'DELETE admin/users/[id]/index': [{ id: 'own-user-2' }, { outside: true }],
  'GET admin/users/[id]/permissions': { id: 'own-user-2' },
  'PUT admin/users/[id]/permissions': { id: 'own-user-2', permissionId: 1, overrides: [{ permissionId: 1, isEnabled: true }] },
  'POST admin/users/[id]/sign-out': { id: 'own-user-2' },
  'PUT admin/users/[id]/role': [{ id: 'own-user-2', role: 'admin' }, { outside: true }],
  'GET admin/users/index': [{ subOrgId: '1001' }, { unused: ['subOrgId'] }],
  'POST admin/users/invite': [{ email: 'n@example.test', firstName: 'N', lastName: 'N', appRoleId: 1 }, { outside: true, left: ['sub_organizationId'] }],
  'POST calendar-integrations/[id]/disconnect': { id: 1981 },
  'GET calendar-integrations/google/connect': {},
  'GET calendar-integrations/index': {},
  'GET calendar-integrations/microsoft/connect': {},
  'POST calendar-integrations/sync': [{ projectId: 1301 }, { unused: ['projectId'] }],
  'POST calendar/db-create-event': { projectId: 1301, newEvent: { ...NEW_EVENT, courseId: 1701, supportActivityId: 1811, roomId: 1851 } },
  'POST calendar/db-delete-event': { eventId: 1952 },
  'POST calendar/db-update-event': { eventId: 1951, event: { title: 'X', courseId: 1701, supportActivityId: 1811, roomId: 1851, instructor: { id: 1502 }, selectedGroups: [1902] } },
  'GET communications/email-log': [{ projectId: '1301' }, { unused: ['projectId'] }],
  'GET courses/[courseId]/audit-history': { courseId: '1701' },
  'PUT courses/activateCourse': { id: 1701 },
  'GET courses/bulk-role-assignments': { courseId: '1701' },
  'POST courses/bulk-role-assignments': { operations: [{ type: 'CREATE', entityType: 'course', entityId: 1701, roleId: 1203 }, { type: 'UPDATE', entityType: 'course', assignmentId: 1741, isRequired: false }, { type: 'UPDATE', entityType: 'module', assignmentId: 1743, isRequired: false }, { type: 'DELETE', entityType: 'module', assignmentId: 1742 }] },
  'GET courses/checklist-items': { courseId: '1701' },
  'POST courses/checklist-items': { courseId: 1701, title: 'N', moduleId: 1711 },
  'PUT courses/checklist-items': { id: '1751', title: 'X', moduleId: 1711 },
  'DELETE courses/checklist-items': { id: '1751' },
  'POST courses/clear-duration-override': { moduleId: 1711 },
  'GET courses/course-objectives': { courseId: '1701' },
  'POST courses/course-objectives': { courseId: 1701, objective: 'N' },
  'PUT courses/course-objectives': { id: 1731, objective: 'X' },
  'DELETE courses/course-objectives': { id: '1731' },
  'POST courses/createActivity': { title: 'N', moduleId: 1711 },
  'POST courses/createCourse': { title: 'N' },
  'GET courses/curriculum-assignments': { courseId: '1701' },
  'POST courses/curriculum-assignments': { courseId: 1701, curriculumIds: [1802] },
  'POST courses/db-create-module': { module: { title: 'N', courseId: 1701 } },
  'POST courses/db-delete-module': { moduleId: 1711 },
  'POST courses/db-update-activities-order': { moduleId: 1711, newActivitiesOrder: [{ id: 1721, ActivityOrder: 1 }] },
  'POST courses/db-update-module': { moduleId: 1711, editedModule: { title: 'X' } },
  'PUT courses/db-update-module': { moduleId: 1711, editedModule: { title: 'X' } },
  'POST courses/db-update-module-content': { editedJSON: { a: 1 }, selectedModuleId: 1711 },
  'PUT courses/deactivateCourse': { id: 1701 },
  'DELETE courses/deleteActivity': { id: '1721' },
  'DELETE courses/deleteCourse': { id: 1702 },
  'POST courses/duplicate': { id: 1701 },
  'POST courses/duplicate-module': { moduleId: 1711 },
  'GET courses/fetchCourses': {},
  'GET courses/getCourseDetails': { id: '1701' },
  'GET courses/getModulesWithActivities': { courseId: '1701' },
  'GET courses/instructors': { courseId: '1701' },
  'POST courses/instructors': { courseId: '1701', instructorId: 1501 },
  'PUT courses/instructors': { courseId: '1701', instructorId: 1503, role: 'x' },
  'DELETE courses/instructors': { courseId: '1701', instructorId: 1503 },
  'GET courses/manage-module-role-assignments': { moduleId: '1711' },
  'POST courses/manage-module-role-assignments': { moduleId: 1711, roleId: 1202 },
  'PUT courses/manage-module-role-assignments': { id: 1742, isRequired: false },
  'DELETE courses/manage-module-role-assignments': { id: '1742' },
  'GET courses/manage-role-assignments': { courseId: '1701' },
  'POST courses/manage-role-assignments': { courseId: 1701, roleId: 1202 },
  'PUT courses/manage-role-assignments': { id: 1741, isRequired: false },
  'DELETE courses/manage-role-assignments': { id: '1741' },
  'GET courses/module-objectives': { moduleId: '1711' },
  'POST courses/module-objectives': { moduleId: 1711, objective: 'N' },
  'PUT courses/module-objectives': { id: 1732, objective: 'X' },
  'DELETE courses/module-objectives': { id: '1732' },
  'POST courses/update-activity-order': { moduleId: 1711, activities: [{ id: 1721, ActivityOrder: 1 }] },
  'PUT courses/update-module-level': { moduleId: 1711, level: 'Beginner' },
  'POST courses/update-module-order': { courseId: 1701, modules: [{ id: 1711, moduleOrder: 1 }] },
  'PUT courses/updateActivity': { id: 1721, title: 'X' },
  'PUT courses/updateCourse': { id: 1701, title: 'X' },
  'PUT courses/updateModuleDuration': { moduleId: 1711, customDuration: 30 },
  'GET courses/versions/[id]': { id: '1706' },
  'POST courses/versions/create-draft': { courseId: 1701, fromVersionId: 1706 },
  'GET courses/versions/index': { courseId: '1701' },
  'POST courses/versions/publish': { versionId: 1707 },
  'POST curriculum-surveys/create': { curriculumId: 1801, title: 'N', provider: 'custom', providerConfig: { formUrl: LINK }, triggerCourseId: 1701 },
  'DELETE curriculum-surveys/delete': { id: 1813 },
  'GET curriculum-surveys/fetch': { id: '1813' },
  'GET curriculum-surveys/list': { curriculumId: '1801' },
  'GET curriculum-surveys/results/fetch': { surveyId: '1813' },
  'PUT curriculum-surveys/update': { id: 1813, title: 'X', triggerCourseId: 1701 },
  'POST curriculums/add-course': { curriculumId: 1802, courseId: 1701 },
  'PUT curriculums/archive': { id: 1802, action: 'archive' },
  'GET curriculums/checklist-items': { curriculumId: '1801' },
  'POST curriculums/checklist-items': { curriculumId: 1801, title: 'N' },
  'PUT curriculums/checklist-items': { id: '1812', title: 'X' },
  'DELETE curriculums/checklist-items': { id: '1812' },
  'POST curriculums/create': { title: 'N' },
  'POST curriculums/createCurriculum': { name: 'N', selectedCourses: [1701], selectedTopicIds: [1601] },
  'DELETE curriculums/delete': { id: 1802 },
  'DELETE curriculums/deleteCurriculum': { id: 1802 },
  'POST curriculums/duplicate': { id: 1801 },
  'POST curriculums/ensureDefault': {},
  'GET curriculums/fetchCurriculums': {},
  'POST curriculums/fetchSingle': { curriculumId: 1801 },
  'DELETE curriculums/remove-course': { curriculumId: 1801, courseId: 1701 },
  'PUT curriculums/update': { id: 1802, title: 'X' },
  'PUT curriculums/updateCurriculum': { id: 1801, name: 'X', selectedCourses: [1701], selectedTopicIds: [1601] },
  'POST email/send-credentials-batch': [{ participants: [{ participant: { id: 'own-person' } }], credentials: [{ tool: 'Own tool' }], projectId: 1301 }, { outside: true, unused: ['participants.0.participant.id'] }],
  'POST email/send-module-link': [{ eventId: 1951, moduleTitle: 'M', activityTitle: 'A', moduleUrl: LINK, participantIds: ['own-person'] }, { outside: true }],
  'POST email/send-survey-batch': [{ participants: [{ participant: { id: 'own-person' } }], projectId: 1301, surveyUrl: LINK, surveyTitle: 'S' }, { outside: true, unused: ['participants.0.participant.id'] }],
  'GET events/[eventId]/index': { eventId: '1951' },
  'POST events/assignInstructor': { eventId: 1951, instructorId: 1502 },
  'POST events/duplicate': { eventId: 1951, start: NEXT_DAY, end: NEXT_DAY },
  'GET events/fetchBySubOrganization': { sub_organizationId: '1001' },
  'GET events/get-progress': { eventId: '1951' },
  'POST events/reset-module-progress': { eventId: 1951, moduleId: 1711 },
  'POST events/save-module-progress': [{ eventId: 1951, moduleId: 1711, activityIds: [1721] }, { unused: ['activityIds.0'] }],
  'POST events/sync-course-progress': { eventId: 1951 },
  'POST groups/assign-curriculum': { groupId: 1902, curriculumId: 1801 },
  'POST groups/calculate-progress': { groupId: 1901, projectId: 1301 },
  'POST groups/clear-progress-cache': { projectId: 1301 },
  'GET groups/fetch-available-curriculums': [{ groupId: '1901', projectId: '1301' }, { unused: ['projectId'] }],
  'GET groups/fetch-group-curriculums': { groupId: '1901' },
  'DELETE groups/remove-curriculum': { groupId: 1901, curriculumId: 1801 },
  'POST instructors/createInstructor': { firstName: 'N', lastName: 'N', email: 'n2@example.test', createdBy: 'x' },
  'DELETE instructors/deleteInstructor': { id: '1502' },
  'GET instructors/fetchInstructors': {},
  'PUT instructors/updateInstructor': { updatedBy: 'x', id: 1501, firstName: 'X', lastName: 'Y', email: 'z@example.test' },
  'GET maps/autocomplete': [{ input: 'Montreal' }, { outside: true }],
  'POST maps/load': { page: 'project' },
  'GET maps/place-details': [{ placeId: 'made-up' }, { outside: true }],
  'GET needs-analysis/index': { projectId: '1301' },
  'POST needs-analysis/index': { projectId: '1301', problemStatement: 'X' },
  'GET notifications/index': {},
  'PATCH notifications/mark-read': { id: 1971 },
  'POST notifications/sync': {},
  'GET organization-tools/[id]': { id: '1861' },
  'PUT organization-tools/[id]': { id: '1861', name: 'X' },
  'DELETE organization-tools/[id]': { id: '1861' },
  'GET organization-tools/index': {},
  'POST organization-tools/index': { name: 'N', sub_organizationId: 1001 },
  'GET organization/get-organization': { organizationId: 'own-org' },
  'GET organization/sign-in-times': {},
  'POST organization/sign-in-times': { choice: 'strict' },
  'GET organization/sub-organizations/[id]': { id: '1001' },
  'PUT organization/sub-organizations/[id]': { id: '1001', title: 'X' },
  'DELETE organization/sub-organizations/[id]': { id: '1002' },
  'GET organization/sub-organizations/index': {},
  'POST organization/update-organization': { organizationId: 'own-org', organizationName: 'X', subOrganizationId: 1001, subOrganizationName: 'X' },
  'POST organization/upload-logo': { organizationId: 'own-org', imageData: 'iVBORw0KGgoAAAANSUhEUg==', contentType: 'image/png' },
  'GET organization/users': {},
  'GET participant-roles/[id]': { id: '1201' },
  'PUT participant-roles/[id]': { id: '1201', title: 'X' },
  'DELETE participant-roles/[id]': { id: '1202' },
  'POST participant-roles/ensure-default': { projectId: 1301 },
  'GET participant-roles/for-dropdown': {},
  'GET participant-roles/index': {},
  'POST participant-roles/index': { title: 'N', sub_organizationId: 1001 },
  'GET participants/[participantId]/tool-access': { participantId: 'own-person' },
  'POST participants/[participantId]/tool-access': { participantId: 'own-person', tool: 'N', username: 'u', accessCode: 'c', organizationToolId: 1861 },
  'PUT participants/[participantId]/tool-access/[toolAccessId]': { participantId: 'own-person', toolAccessId: '1862', tool: 'T', username: 'u', accessCode: 'c', organizationToolId: 1861 },
  'DELETE participants/[participantId]/tool-access/[toolAccessId]': { participantId: 'own-person', toolAccessId: '1862' },
  'POST participants/bulk-assign-group': { participantIds: [1401], groupId: 1901, projectId: 1301 },
  'POST participants/bulk-assign-role': { participantIds: ['own-person'], roleId: 1203 },
  'POST participants/bulk-upload-credentials': [{ projectId: 1301, credentials: [{ email: 'own-person@example.test', toolId: 1861, username: 'u', accessCode: 'c' }] }, { unused: ['credentials.0.email', 'credentials.0.toolId'] }],
  'POST participants/check-training-recipient': [{ projectId: 1301, email: 'own-person@example.test' }, { unused: ['email'] }],
  'GET participants/checklist-items': { participantId: 'own-person', projectId: '1301' },
  'PUT participants/checklist-items': { participantId: 1401, checklistItemId: 1751, completed: true, projectId: 1301 },
  'DELETE participants/delete': { participantId: 'own-person-3' },
  'POST participants/fetch-event-participants-with-tools': { eventId: 1951 },
  'GET participants/fetchSingle': { participantId: 'own-person' },
  'GET participants/get-note': { projectParticipantId: '1401' },
  'GET participants/get-status': { participantId: 'own-person' },
  'POST participants/import-csv': [{ projectId: 1301, participants: [{ firstName: 'N', lastName: 'N', email: 'n@example.test', roleId: 1202 }] }, { unused: ['participants.0.roleId'] }],
  'GET participants/learning-activities': { participantId: 'own-person', projectId: '1301' },
  'POST participants/update-note': { projectParticipantId: 1401, note: 'X' },
  'POST participants/updateParticipant': { participantId: 'own-person', updates: { firstName: 'X', role: { id: 1202 } } },
  'PUT participants/updateParticipant': { participantId: 'own-person', updates: { participantStatus: 'terminated', role: { id: 1202 } }, projectId: 1301 },
  'GET projects/[projectId]/topics': { projectId: '1301' },
  'POST projects/[projectId]/topics': { projectId: '1301', topicId: 1602 },
  'PUT projects/[projectId]/topics/[topicId]': { projectId: '1301', topicId: '1601', title: 'X' },
  'DELETE projects/[projectId]/topics/[topicId]': { projectId: '1301', topicId: '1601' },
  'POST projects/add-curriculum': { projectId: 1301, curriculumId: 1802 },
  'POST projects/add-group': { projectId: 1301, newGroup: { groupName: 'N', chipColor: '#111111', participants: [] } },
  'POST projects/add-participant-to-group': { groupId: 1901, participantId: 1402 },
  'POST projects/addEventGroup': { eventId: 1952, groupId: 1901 },
  'POST projects/addEventParticipant': { eventId: 1952, participantId: 1401 },
  'POST projects/addEventParticipantsAndGroups': [{ eventId: 1952, participants: [1401], groups: [1901] }, { unused: ['participants.0', 'groups.0'] }],
  'GET projects/available-roles': { projectId: '1301' },
  'GET projects/checklist-participant-progress': { projectId: '1301', checklistItemId: '1751' },
  'GET projects/checklist-progress': { projectId: '1301' },
  'POST projects/checklist-progress': { projectId: 1301, checklistItemId: 1751, completed: true, itemType: 'course' },
  'PUT projects/checklist-progress': { id: '1821', completed: true },
  'DELETE projects/checklist-progress': { id: '1821' },
  'GET projects/daily-focus': { projectId: '1301', date: DAY, focus: 'X' },
  'POST projects/daily-focus': { projectId: '1301', date: NEXT_DAY, focus: 'X' },
  'PUT projects/daily-focus': { projectId: '1301', date: DAY, focus: 'X' },
  'DELETE projects/daily-focus': { projectId: '1301', date: DAY, focus: 'X' },
  'GET projects/daily-training-notes': { projectId: '1301', date: DAY, sessionNotes: 'X' },
  'POST projects/daily-training-notes': { projectId: '1301', date: NEXT_DAY, sessionNotes: 'X' },
  'PUT projects/daily-training-notes': { projectId: '1301', date: DAY, sessionNotes: 'X' },
  'DELETE projects/daily-training-notes': { projectId: '1301', date: DAY, sessionNotes: 'X' },
  'POST projects/db-count-enrollee': { projectId: 1301 },
  'POST projects/db-create-multiple-participants': [{ projectId: 1301, newParticipants: ['own-person-3'] }, { unused: ['newParticipants.0'] }],
  'POST projects/db-create-project': { newProject: { cuid: 'n', title: 'N', trainingRecipientId: 1101, curriculumId: 1801, instructorId: 1501, sub_organizationId: 1001 } },
  'POST projects/db-create-project_participant': { projectId: 1301, newParticipant: { participant: { firstName: 'N', lastName: 'N', email: 'n@example.test', roleId: 1201 } } },
  'POST projects/db-delete-many-project_participant': { participantIds: [1401], projectId: 1301 },
  'POST projects/db-delete-project': { projectCUID: 1302 },
  'POST projects/db-delete-project_participant': { participantId: 1401 },
  'GET projects/employees': {},
  'GET projects/fetch-project-settings': { projectId: '1301' },
  'POST projects/fetchEnrolleCourseProgress': { courseId: 1701 },
  'POST projects/fetchEvents': { projectId: 1301 },
  'POST projects/fetchGroupsDetails': { projectId: 1301 },
  'POST projects/fetchParticipants': { projectId: 1301 },
  'POST projects/fetchParticipantsDetails': { projectId: 1301 },
  'POST projects/fetchProjectAgenda': { projectId: 1301 },
  'POST projects/fetchProjectCurriculums': { projectId: 1301 },
  'POST projects/fetchProjectDashboard': { projectId: 1301 },
  'POST projects/fetchProjectSettings': { projectId: 1301 },
  'GET projects/fetchProjects': {},
  'POST projects/fetchSingleProject': { id: 1301 },
  'POST projects/import-agenda': [{ projectId: 1301, trainingPlanId: 1831, selectedGroups: [1901], assignByRole: true, selectedRoles: [1201] }, { unused: ['selectedRoles.0'] }],
  'POST projects/import-curriculum-schedule': { projectId: 1301 },
  'GET projects/instructors': { projectId: '1301' },
  'POST projects/instructors': { projectId: '1301', instructorId: 1502 },
  'PUT projects/instructors': { projectId: '1301', instructorId: 1501, instructorType: 'assistant' },
  'DELETE projects/instructors': { projectId: '1301', instructorId: 1501 },
  'POST projects/markParticipantNotNeeded': { courseId: 1701, enrolleeId: 1401, projectId: 1301 },
  'POST projects/move-participant-between-events': { participantId: 1401, fromEventId: 1951, toEventId: 1952, projectId: 1301 },
  'POST projects/move-participant-between-groups': { participantId: 1401, fromGroupId: 1901, toGroupId: 1901 },
  'GET projects/parking-lot': { projectId: '1301' },
  'POST projects/parking-lot': { projectId: '1301', item: { title: 'N', type: 'issue' } },
  'PUT projects/parking-lot': { projectId: '1301', id: '1621', title: 'X' },
  'DELETE projects/parking-lot': { projectId: '1301', id: '1621' },
  'POST projects/reassign': { projectId: 1301, newUserId: 'own-user-2' },
  'DELETE projects/remove-curriculum': { projectId: 1301, curriculumId: 1801 },
  'POST projects/remove-group': [{ groupId: 1901, projectId: 1301, updatedGroups: [] }, { unused: ['projectId'] }],
  'POST projects/remove-participant-from-group': { groupId: 1901, participantId: 1401 },
  'POST projects/removeEventGroup': { eventId: 1951, groupId: 1901 },
  'POST projects/removeEventParticipant': { eventId: 1951, participantId: 1401 },
  'POST projects/send-calendar-invites': { projectId: 1301, groupIds: [1901], events: [{ id: 1951 }] },
  'POST projects/send-calendar-invites-batch': { projectId: 1301, eventId: 1951, participantIds: ['own-person'] },
  'POST projects/send-single-calendar-invite': [{ projectId: 1301, eventId: 1951, participantEmail: 'own-person@example.test' }, { outside: true }],
  'POST projects/trainer-schedule': { projectId: 1301, events: [{ id: 1951 }] },
  'GET projects/training-report-data': { projectId: '1301' },
  'POST projects/update-group': { groupId: 1901, projectId: 1301, updates: { groupName: 'X' } },
  'PUT projects/update-project-settings': { projectId: 1301, timezone: 'UTC' },
  'PUT projects/update-status': { projectId: 1301, status: 'in_progress' },
  'POST projects/updateAttendanceStatus': { eventId: 1951, participantId: 1401, attendance_status: 'present' },
  'PUT projects/updateProject': [{ id: 1301, title: 'X', trainingRecipientId: 1101, curriculumId: 1802, replacedCurriculumId: 1801 }, { unused: ['replacedCurriculumId'] }],
  'GET rooms/[id]': { id: '1851' },
  'PUT rooms/[id]': { id: '1851', name: 'X', trainingRecipientId: 1102 },
  'DELETE rooms/[id]': { id: '1851' },
  'GET rooms/index': [{ trainingRecipientId: '1101' }, { unused: ['trainingRecipientId'] }],
  'POST rooms/index': { name: 'N', trainingRecipientId: 1101 },
  'POST score-cards/configureCurriculumOverride': { curriculumId: 1801, courseAssessmentId: 1761, isActive: false },
  'POST score-cards/configureProjectOverride': { projectId: 1301, courseAssessmentId: 1761, isActive: false },
  'POST score-cards/createAssessment': { courseId: 1701, title: 'N', maxScore: 20, passingScore: 70 },
  'DELETE score-cards/deleteAssessment': { id: 1765 },
  'GET score-cards/getAssessmentStatus': { assessmentId: '1761', projectId: '1301', curriculumId: '1801' },
  'GET score-cards/getAttemptHistory': { assessmentId: '1761', participantId: '1401' },
  'GET score-cards/getCourseAssessments': { courseId: '1701' },
  'GET score-cards/getCurriculumAssessments': { curriculumId: '1801' },
  'GET score-cards/getParticipantScores': [{ participantId: '1401', courseId: '1701' }, { unused: ['courseId'] }],
  'GET score-cards/getProjectAssessments': { projectId: '1301' },
  'PUT score-cards/overrideScore': { scoreId: 1762, passed: true, overrideReason: 'X' },
  'POST score-cards/recordScore': { courseAssessmentId: 1761, participantId: 1401, instructorId: 1501, scoreEarned: 80, scoreMaximum: 100, assessmentDate: DAY },
  'POST score-cards/toggleAssessmentForProject': { projectId: 1301, courseAssessmentId: 1761, isActive: false },
  'PUT score-cards/updateAssessment': { id: 1761, title: 'X' },
  'GET search/global': { q: 'Project' },
  'POST subscriptions/billing-portal': [{}, { outside: true }],
  'POST subscriptions/cancel': [{}, { outside: true }],
  'POST subscriptions/change-plan': [{ planId: 'professional', interval: 'monthly' }, { outside: true }],
  'POST subscriptions/checkout': [{ planId: 'professional', interval: 'monthly' }, { outside: true }],
  'GET subscriptions/index': {},
  'GET subscriptions/invoices': [{}, { outside: true }],
  'GET subscriptions/payment-method': [{}, { outside: true }],
  'GET subscriptions/plans': {},
  'POST subscriptions/sync': [{}, { outside: true }],
  'POST supportActivities/create': { title: 'N', activityType: 'other', duration: 30, curriculumId: 1801 },
  'DELETE supportActivities/delete': { id: 1811 },
  'POST supportActivities/getByCurriculum': { curriculumId: 1801 },
  'POST supportActivities/getByProject': { projectId: 1301 },
  'PUT supportActivities/update': { id: 1811, title: 'X' },
  'GET topics/[id]': { id: '1602' },
  'PUT topics/[id]': { id: '1602', title: 'X' },
  'DELETE topics/[id]': { id: '1602' },
  'GET topics/index': {},
  'POST topics/index': { title: 'N', sub_organizationId: 1001 },
  'POST training-plans/create': { title: 'N', curriculumId: 1801, projectId: 1302, days: [] },
  'DELETE training-plans/delete': { id: 1831 },
  'GET training-plans/fetch': [{ curriculumId: '1801', projectId: '1301', id: '1831' }, { unused: ['curriculumId', 'projectId'] }],
  'GET training-plans/fetch-for-project': { projectId: '1301' },
  'PUT training-plans/update': { id: 1831, title: 'X', days: [] },
  'POST training-recipients/create': { name: 'N' },
  'POST training-recipients/createOrFind': { name: 'N' },
  'DELETE training-recipients/delete': { id: 1102 },
  'GET training-recipients/fetch-participants': { trainingRecipientId: '1101', projectId: '1301' },
  'GET training-recipients/fetchActivity': { id: '1101' },
  'GET training-recipients/fetchAll': {},
  'GET training-recipients/fetchSingle': { id: '1101' },
  'GET training-recipients/fetchTrainingRecipients': {},
  'PUT training-recipients/update': { id: 1101, name: 'X' },
  'GET training-records/filter-options': [{ projectId: '1301' }, { unused: ['projectId'] }],
  'GET training-records/index': [{ projectId: '1301', projects: '1301', participants: 'own-person', courses: '1701', instructors: '1501', assessments: '1761', trainingRecipients: 'Own recipient', companies: 'Own recipient', topics: 'Own topic', status: 'Scheduled' }, { unused: ['projectId', 'projects', 'participants', 'courses', 'instructors', 'assessments'], names: ['trainingRecipients', 'companies', 'topics', 'status'] }],
  'GET training-records/summary': [{ projectId: '1301', projects: '1301', participants: 'own-person', courses: '1701', instructors: '1501', assessments: '1761', trainingRecipients: 'Own recipient', companies: 'Own recipient', topics: 'Own topic', status: 'Scheduled', groupBy: 'courses' }, { unused: ['projectId', 'projects', 'participants', 'courses', 'instructors', 'assessments'], names: ['trainingRecipients', 'companies', 'topics', 'status'] }]
};

/** Routes that are not asked here, by the reason why */
const NOT_ASKED = {
  'only passes the request back, and reads no record': [
    'POST calendar/delete', 'POST courses/delete-module', 'POST courses/edit-module', 'POST courses/update-modules-content', 'POST projects/addEmployees', 'POST projects/addManyParticipants',
    'POST projects/addParticipant', 'POST projects/addProject', 'GET projects/import-agenda', 'POST projects/groupsFromProjectEmployees', 'POST projects/removeParticipant', 'POST projects/removeProject', 'POST projects/updateParticipant'
  ],
  'names no record: it works for the signed-in person and their current organization': [
    'GET ai/smartpulse-usage', 'POST ai/summarize-session-notes', 'GET auth/in-use', 'POST auth/in-use', 'POST auth/sign-out-everywhere', 'POST onboarding/complete', 'POST onboarding/confirm-email', 'POST onboarding/invitations', 'POST organization/sub-organizations/create', 'POST subscriptions/reactivate',
    'GET user', 'GET user/profile', 'PUT user/profile'
  ],
  'chooses the current organization, from the memberships the sign-in service gives': [
    'POST organization/initialize-session', 'GET organization/list-organizations', 'GET organization/list-parent-organizations', 'POST organization/switch-organization', 'POST organization/switch-parent-organization'
  ],
  'a file or a photo, not a record (imageRoutes.test.mjs)': ['POST images/save-from-url', 'POST images/upload', 'GET maps/photo']
};

// Each request has a database of its own, also for what it still does after its answer
const current = new AsyncLocalStorage();
useAsSharedClient(() => current.getStore());
const { createScopedDb } = await import('../../src/lib/api/scopedDb.js');
const { hasOwner, ownQuery } = await import('../../src/lib/prisma/ownRecords.js');
const { OTHER_OWNERS } = await import('../../src/lib/prisma/tenancy.js');

const pathOf = (name) => name.slice(name.indexOf(' ') + 1);
const methodOf = (name) => name.slice(0, name.indexOf(' '));
/** The handler of a route, also when the route's default export is a function around it */
async function load(path) {
  const before = made.length;
  const { default: route } = await import(new URL(`../../src/pages/api/${path}.js`, import.meta.url));
  if (made.length > before) handlers.set(path, typeof route === 'function' ? made.at(-1) : route);
  return handlers.get(path);
}
const handlers = new Map();

const filled = (store) => Object.fromEntries(Object.entries(structuredClone(store.tables)).filter(([, rows]) => rows.length > 0));
const quietly = async (work) => {
  const { log, warn, error } = console;
  Object.assign(console, { log() {}, warn() {}, error() {} });
  try { return await work(); } finally { Object.assign(console, { log, warn, error }); }
};

/** The request as the route sees it, noting every id the route looks for that is not in it */
function watched(value, path, missing) {
  if (value === null || typeof value !== 'object') return value;
  return new Proxy(value, {
    get(target, key) {
      const inner = Reflect.get(target, key);
      if (typeof key !== 'string' || /json/i.test(key)) return inner; // content is saved as it is
      if (inner === undefined && /[a-z]Ids?$/.test(key) && key !== 'externalId') missing.add([...path, key].join('.'));
      return watched(inner, [...path, key], missing);
    }
  });
}

/** `failure`: { at, error } makes one call to the database fail */
const { encrypt } = await import('../../src/lib/crypto/index.js');
const { ORGANIZATION_COOKIE_NAME } = await import('../../src/lib/auth/sessionIdentity.js');
const SIGNED_IN = { // as the browser and the session check say it
  headers: { cookie: `${ORGANIZATION_COOKIE_NAME}=${encodeURIComponent(encrypt({ organizationId: OWN_CONTEXT.organizationId }))}` },
  cookies: { workos_user_id: OWN_CONTEXT.userId }, auth: { userId: OWN_CONTEXT.userId }
};
async function send(name, values, failure, prepare = (rows) => rows, through = (db) => db) {
  const route = await load(pathOf(name));
  const method = methodOf(name);
  const store = Object.assign(createSchemaDb(prepare(twoOrganizations())), { outside: [] });
  const before = filled(store);
  const counted = { calls: 0 };
  store.db = through(failingAt(store.db, failure?.at, failure?.error, counted));
  const res = makeRes();
  const missing = new Set();
  const orgContext = structuredClone(OWN_CONTEXT);
  const query = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value !== null && typeof value === 'object' ? value : String(value)]));
  await quietly(() => current.run(store, async () => {
    try {
      await route[method]({ method, url: '/', query: watched(query, [], missing), body: watched(structuredClone(values), [], missing), orgContext, ...structuredClone(SIGNED_IN), db: createScopedDb(orgContext) }, res);
    } catch (error) {
      // As createHandler answers: an error with a status of its own, or a record the database did not find
      const status = error?.statusCode ?? (error?.code === 'P2025' ? 404 : undefined);
      if (status === undefined && store.outside.length === 0 && !failure) throw error;
      if (status !== undefined) Object.assign(res, { statusCode: status, body: { error: error.message } });
    }
    for (let turn = 0; turn < 5; turn += 1) await new Promise(setImmediate); // what goes on after the answer
  }));
  return { status: res.statusCode, text: JSON.stringify(res.body ?? null), before, after: filled(store), outside: store.outside, read: store.read, missing: [...missing], calls: counted.calls };
}

/** Every id in a request, as the path that leads to it */
function idsIn(value, path = []) {
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => idsIn(inner, [...path, key]));
  return twinOf(value) === undefined ? [] : [path];
}

function swapped(request, paths, to = twinOf) {
  const copy = structuredClone(request);
  for (const path of paths) {
    const holder = path.slice(0, -1).reduce((value, key) => value[key], copy);
    holder[path.at(-1)] = to(holder[path.at(-1)]);
  }
  return copy;
}

/** The same value as nobody has it, in either organization */
function nobodysOf(value) {
  const twin = twinOf(value);
  if (typeof twin === 'number') return twin + SHIFT;
  return twin.startsWith('foreign-') ? twin.replace('foreign-', 'nobodys-') : String(Number(twin) + SHIFT);
}
/** What an answer says, whichever of the two was asked for */
const saidOf = ({ status, text }) => [status, text.replaceAll('nobodys-', 'foreign-').replace(/\b\d{8,}\b/g, (number) => (Number(number) > 2 * SHIFT ? String(Number(number) - SHIFT) : number))];

const isForeign = (value) => (typeof value === 'number' ? value > SHIFT : typeof value === 'string' && value.startsWith('foreign-'));
const FOREIGN = Object.fromEntries(Object.entries(twoOrganizations()).map(([table, rows]) => [table, rows.filter((row) => isForeign(row.id))]));

/** What an answer, or a message to an outside service, shows of the other organization, apart from what the request itself said */
function shown(text, request) {
  const said = JSON.stringify(request);
  return [...new Set(text.match(/[^"\\]*foreign[^"\\]*/gi) ?? [])].filter((words) => !said.includes(words));
}

function check(name, request, answer, what) {
  assert.deepEqual(shown(answer.text, request), [], `${name} ${what}: the answer shows the other organization`);
  assert.deepEqual(answer.outside.flatMap((text) => shown(text, request)), [], `${name} ${what}: an outside service is told of the other organization`);
  for (const [table, rows] of Object.entries(answer.after)) {
    const theirs = new Set((FOREIGN[table] ?? []).map((row) => row.id));
    assert.deepEqual(rows.filter((row) => theirs.has(row.id)), (answer.before[table] ?? []).filter((row) => theirs.has(row.id)), `${name} ${what}: changes ${table} of the other organization`);
    for (const [field, other, key] of linksOf(table)) {
      const linked = rows.filter((row) => !theirs.has(row.id) && (FOREIGN[other] ?? []).some((their) => their[key] === row[field]));
      assert.deepEqual(linked, [], `${name} ${what}: links ${table}.${field} to the other organization`);
    }
  }
  for (const [table, rows] of Object.entries(FOREIGN)) assert.equal((answer.after[table] ?? []).filter((row) => isForeign(row.id) && rows.some((their) => their.id === row.id)).length, rows.length, `${name} ${what}: deletes ${table} of the other organization`);
}

for (const [name, entry] of Object.entries(REQUESTS)) {
  const [request, { unused = [], left = [], outside: reachesOutside = false } = {}] = Array.isArray(entry) ? entry : [entry];
  test(name, async () => {
    const own = await send(name, request);
    if (reachesOutside) assert.ok(own.outside.length > 0, `the own request does not get as far as the outside service: ${own.status} ${own.text.slice(0, 200)}`);
    else assert.ok(own.status >= 200 && own.status < 400, `the route refuses its own request, so the request in REQUESTS no longer fits: ${own.status} ${own.text.slice(0, 200)}`);
    check(name, request, own, 'own request');
    const anyItem = (id) => id.replace(/\.\d+\./g, '.*.'); // in a list, one item with the id is enough
    const given = idsIn(request).map((path) => anyItem(path.join('.')));
    assert.deepEqual(own.missing.filter((id) => !left.includes(id) && !given.includes(anyItem(id))), [], `${name} can read these ids too. Add them to its request in REQUESTS`);

    const ids = idsIn(request);
    const each = ids.map((path) => [path]);
    for (const paths of ids.length > 1 ? [...each, ids] : each) {
      const foreign = swapped(request, paths);
      const what = paths.map((path) => path.join('.')).join(' + ');
      const answer = await send(name, foreign);
      check(name, foreign, answer, what);
      const isUnused = paths.every((path) => unused.includes(path.join('.')));
      if (isUnused) {
        assert.ok(answer.status >= 200 && answer.status < 300, `${name} ${what}: ${answer.status} ${answer.text.slice(0, 200)}`);
        continue;
      }
      assert.ok(answer.status >= 400 && answer.status < 500, `${name} takes ${what} of another organization: ${answer.status} ${answer.text.slice(0, 200)}. Look the record up together with the caller's organization (src/lib/api/orgGuards.js)`);
      assert.deepEqual(answer.after, answer.before, `${name} ${what}: refused, but something changed`);
      assert.deepEqual(answer.outside, [], `${name} ${what}: refused, but an outside service was asked`);
      assert.deepEqual(saidOf(answer), saidOf(await send(name, swapped(request, paths, nobodysOf))), `${name} ${what}: another organization's is refused in other words than one that doesn't exist. Say the same for both`);
    }
  });
}

// Every link in the database, one at a time, leads to the other organization, as a link from before the
// checks still can. The requests that read its table may show nothing of what it leads to, except the
// name and email of a person. New links and new routes are included by themselves.
const LINK_ROWS = twoOrganizations();
const ownRows = (table, rows = LINK_ROWS) => (rows[table] ?? []).filter((row) => !isForeign(row.id));
/** Not a link between two organizations: it says which organization this is */
const NOT_A_LINK = ['sub_organizations.organizationId'];
const LINKS = Object.keys(LINK_ROWS).filter((table) => ownRows(table).length > 0).flatMap((table) => linksOf(table)
  .filter(([field, other]) => (FOREIGN[other] ?? []).length > 0 && !NOT_A_LINK.includes(`${table}.${field}`))
  .map(([field, other, key]) => ({ table, field, target: FOREIGN[other][0][key], ownTarget: ownRows(other)[0][key] })));
const requestOf = (entry) => (Array.isArray(entry) ? entry[0] : entry);
let tablesRead;
/** Per request: the tables it reads */
const readTables = () => (tablesRead ??= (async () => {
  const read = new Map();
  for (const [name, entry] of Object.entries(REQUESTS)) read.set(name, (await send(name, requestOf(entry))).read);
  return read;
})());
const nameOrEmail = (words) => !/foreign/i.test(words.replace(/^Foreign$|Foreign (person|instructor|user)[-\d ]*|foreign-(person|instructor|user)[-\d]*(@example\.test)?/g, ''));

/** Per request: its normal answer, with a link that is empty in the test data led to an own record */
const normalAnswers = new Map();
async function normalAnswer(name, request, { table, field, ownTarget }) {
  const isEmpty = ownRows(table).some((row) => (row[field] ?? null) === null);
  const key = [name, JSON.stringify(request), isEmpty ? `${table}.${field}` : ''].join(' ');
  const filled = (rows) => { for (const row of ownRows(table, rows)) row[field] ??= ownTarget; return rows; };
  if (!normalAnswers.has(key)) normalAnswers.set(key, readJson((await send(name, request, undefined, isEmpty ? filled : undefined)).text));
  return normalAnswers.get(key);
}
/**
 * The same request; when it names the link itself also without it: then the older link stays; and
 * without its filters, because a filter on the link leaves out the very record that has it
 */
function* everyWay(name, field) {
  const request = requestOf(REQUESTS[name]);
  yield request;
  const { unused = [], names = [] } = REQUESTS[name][1] ?? {};
  if (unused.length > 0) yield Object.fromEntries(Object.entries(request).filter(([key]) => ![...unused, ...names].includes(key)));
  const copy = structuredClone(request);
  const holder = [copy, copy.event, copy.updates].find((part) => part && typeof part === 'object' && field in part);
  if (!holder) return;
  delete holder[field];
  yield copy;
}
const readJson = (text) => { try { return JSON.parse(text); } catch { return null; } };
/** Where the answer leaves out a record, or its name, that it normally shows, but still gives its id */
function idsLeft(value, normal, ids, path = []) {
  if (!value || typeof value !== 'object' || !normal || typeof normal !== 'object') return [];
  const isLeftOut = Object.keys(normal).some((key) => (normal[key] ?? null) !== null && (value[key] ?? null) === null);
  return Object.entries(value).flatMap(([key, inner]) => (isLeftOut && key !== 'id' && ids.includes(inner) ? [[...path, key].join('.')] : idsLeft(inner, normal[key], ids, [...path, key])));
}
for (const link of LINKS) {
  const { table, field, target } = link;
  test(`${table}.${field} leads to the other organization: nothing of it is shown`, async () => {
    const olderLink = (rows) => {
      for (const row of ownRows(table, rows)) row[field] = twinOf(row[field]) ?? target;
      return rows;
    };
    for (const [name, read] of await readTables()) {
      if (!read.has(table)) continue;
      for (const request of everyWay(name, field)) {
        const answer = await send(name, request, undefined, olderLink).catch((error) => assert.fail(`${name}: ${error.message}`));
        const words = [answer.text, ...answer.outside].flatMap((text) => shown(text, request)).filter((text) => !nameOrEmail(text));
        assert.deepEqual(words, [], `${name} shows it. A list: filter it with ownContent; one record: ownOrNull (src/lib/prisma/tenancy.js)`);
        const ids = ownRows(table, olderLink(twoOrganizations())).map((row) => row[field]);
        assert.deepEqual(idsLeft(readJson(answer.text), await normalAnswer(name, request, link), ids), [], `${name} leaves the record out but still gives its id`);
      }
    }
  });
}

/** Numbers that differ from the normal answer. A list that left something out is not compared, and neither are ids. */
function numbersMoved(value, normal, path = []) {
  const isNumber = (one) => typeof one === 'number' || /^\d+(\.\d+)?$/.test(one);
  if (isNumber(value) && isNumber(normal)) return value === normal || /(^id|Ids?)$/.test(path.at(-1)) ? [] : [`${path.join('.')}: ${normal} -> ${value}`];
  if (!value || typeof value !== 'object' || !normal || typeof normal !== 'object') return [];
  if (Array.isArray(value) && value.length !== normal.length) return [];
  return Object.entries(value).flatMap(([key, inner]) => numbersMoved(inner, normal[key], [...path, key]));
}

// These links lead from a record to one other record, which is not shown when it is another organization's.
// That is all that changes: whatever is counted or calculated is the same as with an own record there
// (one that no request asks about, because a course counts only its own events).
const SINGLE = ['events.courseId', 'events.supportActivityId', 'events.roomId', 'projects.trainingRecipientId', 'participants.roleId', 'participants.trainingRecipientId',
  'project_participants.trainingRecipientId', 'course_checklist_items.moduleId', 'curriculum_surveys.triggerCourseId', 'course_participant_roles.roleId', 'module_participant_roles.roleId'];
const UNASKED = 1999;
/** Lists of roles and clients, and of the events of a client: these count or choose by the link itself */
const BY_THE_LINK = ['GET participant-roles/index', 'GET training-recipients/fetchAll', 'GET training-recipients/fetchTrainingRecipients', 'GET events/fetchBySubOrganization'];
/** Somebody was at every event, so that the percentages are not all 0 */
const attended = (rows) => { rows.event_attendees = ownRows('events', rows).map(({ id }, i) => ({ id: 1960 + i, eventsId: id, enrolleeId: 1401, attendance_status: 'present' })); return rows; };
for (const name of SINGLE) {
  const [table, field] = name.split('.');
  test(`${name} leads to the other organization: no number changes`, async () => {
    const [, other] = linksOf(table).find(([key]) => key === field);
    const leadingTo = (id) => (rows) => {
      rows[other].push({ ...ownRows(other, rows)[0], id: UNASKED });
      for (const row of ownRows(table, rows)) row[field] = id;
      return rows;
    };
    const requests = [...await readTables()].filter(([request, read]) => read.has(table) && !(BY_THE_LINK.includes(request) && !table.startsWith('event'))).map(([request]) => request);
    assert.ok(requests.length > 0);
    const moved = {};
    for (const request of requests) {
      const ask = (id) => send(request, requestOf(REQUESTS[request]), undefined, (rows) => attended(leadingTo(id)(rows)))
        // It adds somebody to an event who is there already
        .catch(() => send(request, requestOf(REQUESTS[request]), undefined, leadingTo(id)));
      const [own, foreign] = (await Promise.all([UNASKED, FOREIGN[other][0].id].map(ask))).map(({ text }) => readJson(text));
      const numbers = numbersMoved(foreign, own);
      if (numbers.length > 0) moved[request] = numbers;
    }
    assert.deepEqual(moved, {}, 'calculate first, then leave out what is not shown');
  });
}
test('the percentages these tests compare are not 0', async () => {
  const { data } = readJson((await send('POST projects/fetchProjectDashboard', requestOf(REQUESTS['POST projects/fetchProjectDashboard']), undefined, attended)).text);
  assert.ok(data.metrics.overallCompletion.breakdown.learning > 0 && data.metrics.overallCompletion.breakdown.attendance > 0);
});

// The other side of the same rule: what the own links lead to stays in the answers
const PERSON = ['Own role', 'Own recipient'];
const ownModule = (rows) => Object.assign(ownRows('course_checklist_items', rows)[0], { moduleId: ownRows('modules', rows)[0].id }) && rows;
const ownTrigger = (rows) => Object.assign(ownRows('curriculum_surveys', rows)[0], { triggerCourseId: ownRows('courses', rows)[0].id }) && rows;
const STAYS = {
  'GET courses/bulk-role-assignments': [['Own role']],
  'GET courses/checklist-items': [['Own module'], ownModule],
  'PUT courses/checklist-items': [['Own module']],
  'POST courses/checklist-items': [['Own module']],
  // The list sends no instructor record (issue #249): its course and module titles stay
  'GET courses/fetchCourses': [['Own course', 'Own module']],
  'PUT courses/manage-module-role-assignments': [['Own role']],
  'PUT courses/manage-role-assignments': [['Own role']],
  'GET courses/versions/[id]': [['Own module version', 'Own activity version']],
  'GET curriculum-surveys/fetch': [['Own course'], ownTrigger],
  'GET curriculum-surveys/list': [['Own course'], ownTrigger],
  'GET curriculums/fetchCurriculums': [['Own course', 'Own project', 'Own topic']],
  'GET events/[eventId]/index': [[...PERSON, 'Own course', 'Own group']],
  'GET events/fetchBySubOrganization': [['Own group']],
  'POST participants/check-training-recipient': [['Own recipient']],
  'POST participants/fetch-event-participants-with-tools': [['Own role']],
  'GET participants/fetchSingle': [[...PERSON, 'Own group', 'Own event', 'Own course', 'Own assessment', 'Own course item']],
  'PUT participants/updateParticipant': [PERSON],
  'GET projects/checklist-participant-progress': [['Own role']],
  'GET projects/checklist-progress': [['Own module'], ownModule],
  'POST projects/checklist-progress': [['Own module'], ownModule],
  'PUT projects/checklist-progress': [['Own module'], ownModule],
  'POST projects/db-create-project_participant': [PERSON],
  'POST projects/fetchParticipants': [PERSON],
  'POST projects/fetchParticipantsDetails': [[...PERSON, 'Own group']],
  'POST projects/reassign': [['Own recipient']],
  // One person of the client itself, one of another client in a project of this one
  'GET training-recipients/fetch-participants': [[...PERSON, 'Own unused recipient'], (rows) => Object.assign(ownRows('participants', rows)[0], { trainingRecipientId: 1102 }) && rows],
  // The people filter has only a person's name and department (issue #209); the companies list has the recipient
  'GET training-records/filter-options': [['Own recipient', 'Own topic']],
  'GET training-records/index': [[...PERSON, 'Own course', 'Own topic', 'Own instructor', 'Own project']],
  'GET training-records/summary': [['Own recipient', 'Own course', 'Own instructor', 'Own project']]
};
for (const [name, [words, prepare]] of Object.entries(STAYS)) {
  test(`${name}: what is the organization's own stays in the answer`, async () => {
    const { text } = await send(name, requestOf(REQUESTS[name]), undefined, prepare);
    assert.deepEqual(words.filter((word) => !new RegExp(`"${word}[ \\d]*"`).test(text)), []);
  });
}

test('a person who comes back to a project: a group of another organization is not shown', async () => {
  const [enrolment] = ownRows('project_participants');
  const email = ownRows('participants').find((row) => row.id === enrolment.participantId).email;
  const request = { projectId: enrolment.projectId, newParticipant: { participant: { firstName: 'N', lastName: 'N', email } } };
  for (const olderLink of [false, true]) {
    const { status, text } = await send('POST projects/db-create-project_participant', request, undefined, (rows) => {
      ownRows('project_participants', rows)[0].status = 'removed';
      if (olderLink) for (const row of ownRows('group_participants', rows)) row.groupId = twinOf(row.groupId);
      return rows;
    });
    assert.equal(status, 200, text);
    assert.deepEqual(shown(text, request), []);
    assert.equal(text.includes('Own group'), !olderLink);
  }
});

// A form sends a link back as it was shown: empty, when it leads to another organization. The stored
// link then stays. An own one can be emptied.
const COURSE = { courseId: 1701, supportActivityId: 1811 };
const ROOM = { roomId: 1851 };
const FORMS = {
  'POST calendar/db-update-event': ['events', 1951, { ...COURSE, ...ROOM }, (sent) => ({ eventId: 1951, event: { title: 'X', ...sent } })],
  'PUT courses/checklist-items': ['course_checklist_items', 1751, { moduleId: 1711 }, (sent) => ({ id: '1751', title: 'X', ...sent })],
  'PUT projects/updateProject': ['projects', 1301, { trainingRecipientId: 1101 }, (sent) => ({ id: 1301, title: 'X', ...sent })],
};
/** Sends the form with its links empty; returns the links that are stored afterwards */
async function saveEmpty(name, { value = null, isForeignLink, saved = {}, sent = {} }) {
  const [table, id, links, request] = FORMS[name];
  const stored = Object.fromEntries(Object.entries(links).map(([field, own]) => [field, isForeignLink ? twinOf(own) : own]));
  const empty = Object.fromEntries(Object.keys(links).map((field) => [field, value]));
  const { status, text, after } = await send(name, request({ ...empty, ...sent }), undefined, (rows) => { Object.assign(rows[table].find((row) => row.id === id), stored, saved); return rows; });
  assert.equal(status, 200, text);
  assert.deepEqual(shown(text, {}), []);
  const row = after[table].find((one) => one.id === id);
  return { stored, now: Object.fromEntries(Object.keys(links).map((field) => [field, row[field] ?? null])) };
}
const emptied = (links) => Object.fromEntries(Object.keys(links).map((field) => [field, null]));
for (const name of Object.keys(FORMS)) {
  test(`${name}: an empty link clears an own one, never one that was not shown`, async () => {
    for (const value of [null, '']) {
      const hidden = await saveEmpty(name, { value, isForeignLink: true });
      assert.deepEqual(hidden.now, hidden.stored, `sent as ${JSON.stringify(value)}`);
      const own = await saveEmpty(name, { value, isForeignLink: false });
      assert.deepEqual(own.now, emptied(own.stored), `an own one, sent as ${JSON.stringify(value)}`);
    }
  });
}

test('an event: a link that is not shown is cleared only by a change that is about it', async () => {
  const COURSE_EVENT = { eventType: 'course', deliveryMode: 'in_person' };
  for (const [what, saved, sent, cleared] of [
    ['nothing else changes', COURSE_EVENT, COURSE_EVENT, {}],
    ['another kind of event', COURSE_EVENT, { eventType: 'other', deliveryMode: 'in_person' }, COURSE],
    ['it becomes remote', COURSE_EVENT, { eventType: 'course', deliveryMode: 'remote' }, ROOM],
    ['both', COURSE_EVENT, { eventType: 'other', deliveryMode: 'remote' }, { ...COURSE, ...ROOM }],
    ['it is no longer remote', { eventType: 'course', deliveryMode: 'remote' }, COURSE_EVENT, {}],
    ['it was remote already', { eventType: 'course', deliveryMode: 'remote' }, { deliveryMode: 'remote' }, {}],
    ['no kind is stored, which a form shows as other', { eventType: null, deliveryMode: null }, { eventType: 'other', deliveryMode: 'in_person' }, {}],
    ['no kind is stored, and it gets one', { eventType: null }, { eventType: 'supportActivity' }, COURSE],
    ['the kind is sent empty', COURSE_EVENT, { eventType: '', deliveryMode: 'in_person' }, {}],
    ['an empty kind is stored, which a form shows as other', { eventType: '' }, { eventType: 'other' }, {}],
    ['the kind is not sent', COURSE_EVENT, { eventType: undefined, start: '2030-01-01T09:00:00Z', end: '2030-01-01T10:00:00Z' }, {}],
  ]) {
    const { stored, now } = await saveEmpty('POST calendar/db-update-event', { isForeignLink: true, saved, sent });
    assert.deepEqual(now, { ...stored, ...emptied(cleared) }, what);
  }
});

test('the counts of a version are of the own organization; any progress locks it', async () => {
  for (const [enrolments, expected] of [[[], [0, false]], [[1401], [1, true]], [[twinOf(1401)], [0, true]], [[1401, twinOf(1401)], [1, true]]]) {
    const prepare = (rows) => {
      rows.courses_enrollee_progress = enrolments.map((enrolleeId, i) => ({ id: 1823 + i, courseId: 1701, courseVersionId: 1706, enrolleeId, completed: false }));
      rows.events.forEach((row) => { row.courseVersionId = 1706; });
      return rows;
    };
    const { version } = JSON.parse((await send('GET courses/versions/[id]', { id: '1706' }, undefined, prepare)).text);
    const { versions } = JSON.parse((await send('GET courses/versions/index', { courseId: '1701' }, undefined, prepare)).text);
    for (const one of [version, versions.find((row) => row.id === 1706)]) assert.deepEqual([one.participantCount, one.isLocked, one._count.enrollee_progress], [...expected, expected[0]], String(enrolments));
    assert.equal(version.eventCount, ownRows('events').filter((row) => ownRows('projects').some((project) => project.id === row.projectId)).length);
  }
});

test('every table a request reads has a row in twoOrganizations, so that its links are tried', async () => {
  const read = new Set([...(await readTables()).values()].flatMap((tables) => [...tables]));
  const empty = [...read].filter((table) => ownRows(table).length === 0 && linksOf(table).some(([, other]) => (FOREIGN[other] ?? []).length > 0));
  assert.deepEqual(empty, []);
});

// Every question to the database goes through the filter of req.db, also in the routes that don't use req.db yet
// (src/lib/prisma/ownRecords.js). On normal data the filter changes no answer and nothing that is saved.
function filtered(db) {
  return new Proxy(db, {
    get(client, name) {
      if (name === '$transaction') return (work, options) => client.$transaction(typeof work === 'function' ? (tx) => work(filtered(tx)) : work, options);
      const table = client[name];
      if (!hasOwner(name) || !table) return table;
      const ask = (operation) => (args) => table[operation](operation === 'upsert' ? args : ownQuery(name, operation, args, OWN_CONTEXT.subOrganizationIds).args);
      return new Proxy(table, { get: (_, operation) => (typeof table[operation] === 'function' ? ask(operation) : table[operation]) });
    }
  });
}

test('the filter of req.db changes no answer and nothing that is saved, in any route', async () => {
  // What is never the same twice: a moment, how long a service took, a mark made of random letters
  const withoutTimes = (value) => JSON.stringify(value).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z|\b1\d{12}\b|(?<="signInMark":)"[^"]+"|(?<="durationMs":)\d+/g, 'a time');
  const changed = [];
  for (const [name, entry] of Object.entries(REQUESTS)) {
    const [values] = [entry].flat();
    const [plain, own] = [await send(name, values), await send(name, values, undefined, undefined, filtered)];
    if (own.status !== plain.status || withoutTimes(own.text) !== withoutTimes(plain.text)) changed.push(`${name}: answers ${own.status}, not ${plain.status}`);
    for (const table of Object.keys(plain.after)) if (withoutTimes(own.after[table]) !== withoutTimes(plain.after[table])) changed.push(`${name}: ${table}`);
  }
  assert.deepEqual(changed, []);
});

/** What still answers when every course, or every project, is deleted. A list of everything, or a part that isn't named */
const WITHOUT_IT = {
  courses: {
    'GET courses/fetchCourses': 'a list', 'POST courses/createCourse': 'a new one',
    'GET score-cards/getCurriculumAssessments': 'of a curriculum', 'GET score-cards/getParticipantScores': 'of a person', 'GET score-cards/getProjectAssessments': 'of a project',
    'GET courses/versions/[id]': 'no screen calls it (issue 252)', 'POST courses/versions/publish': 'no screen calls it (issue 252)'
  },
  projects: {
    'GET projects/fetchProjects': 'a list', 'GET events/fetchBySubOrganization': 'a list', 'POST projects/db-create-project': 'a new one', 'GET projects/employees': 'made up',
    'POST projects/db-delete-many-project_participant': 'a list of people', 'POST projects/fetchEnrolleCourseProgress': 'a list of people'
  }
};
const PLACES = { courses: ['courses/', 'score-cards/'], projects: ['projects/', 'groups/', 'events/', 'calendar/'] };

test('a part of a deleted course or project isn\'t found, and nothing changes, whichever route is asked', async () => {
  for (const [whole, places] of Object.entries(PLACES)) {
    const deleted = (rows) => { for (const row of rows[whole]) row.deletedAt = new Date(0); return rows; };
    const answering = [];
    for (const name of Object.keys(REQUESTS).filter((one) => places.some((place) => pathOf(one).startsWith(place)))) {
      if ((await send(name, requestOf(REQUESTS[name]))).status >= 300) continue; // not asked as a screen does
      const { status, before, after } = await send(name, requestOf(REQUESTS[name]), undefined, deleted);
      if (status !== 404) answering.push(name);
      else assert.deepEqual(after, before, `${name} answers "not found", and nothing changes`);
    }
    assert.deepEqual(answering.sort(), Object.keys(WITHOUT_IT[whole]).sort(), `The ${whole} are deleted: ask for the part by its number, through req.db`);
  }
});

// The routes that stay on the shared client (sharedClient.stays.json): req.db refuses what they ask about, because it is of
// the organization itself or of the signed-in person. So each question has to say whose: the caller's organization, their sub-organizations, they
// themselves, a record that the request names, which is swapped above, or one that an earlier question of this kind found.
const STAYS_SHARED = JSON.parse(readFileSync(new URL('./sharedClient.stays.json', import.meta.url), 'utf8'));
const [OF_THE_ORGANIZATION, CHOOSES, OF_THE_PLATFORM, OF_THE_PERSON, ONE_STEP] = Object.keys(STAYS_SHARED);
const OWN_FILTER = Object.keys(STAYS_SHARED).find((reason) => reason.includes('with a filter of its own'));
/** Those that name no record and so aren't in REQUESTS */
const ALSO_ASKED = {
  'POST organization/sub-organizations/create': { title: 'N' },
  'GET user': {}, 'GET user/profile': {}, 'PUT user/profile': { firstName: 'N' }, 'POST auth/sign-out-everywhere': {},
  'POST onboarding/complete': { organizationName: 'N' }, 'POST onboarding/invitations': { teamInvites: [{ email: 'n@example.test', role: 'member' }] }
};
/** And the questions that are about everybody, with the reason */
const ABOUT_EVERYBODY = {
  'POST admin/users/invite: user.findUnique {"email":"n@example.test"}': 'an address has one account, whatever the organization',
  'POST admin/users/invite: user.findMany {"email":{"equals":"n@example.test","mode":"insensitive"}}': 'the same, in other capitals'
};
const valuesIn = (value) => (value !== null && typeof value === 'object' && !(value instanceof Date) ? Object.values(value).flatMap(valuesIn) : [value]);
const idsOf = (found) => [found].flat().flatMap((row) => (row && typeof row === 'object' ? [row.id, row.userId, row.organizationId, row.workos_user_id, row.stripeSubscriptionId, row.stripeCustomerId].filter(Boolean) : []));

/** Notes in `unclear` each question that doesn't say whose records it is about. `known`: what may be named */
function questioned(db, known, unclear) {
  const noted = (what, named, work) => async (...args) => {
    if (!valuesIn(named(args)).some((value) => known.has(value))) { unclear.push(`${what} ${JSON.stringify(named(args))}`); return work(...args); }
    const found = await work(...args);
    for (const id of idsOf(found)) known.add(id);
    return found;
  };
  return new Proxy(db, {
    get(client, name) {
      if (name === '$transaction') return (work, options) => client.$transaction(typeof work === 'function' ? (tx) => work(questioned(tx, known, unclear)) : work, options);
      const table = client[name];
      if (typeof name === 'string' && /^\$(query|execute)Raw/.test(name)) return (...args) => (args.length > 1 ? noted(name, (given) => given.slice(1), table)(...args) : table(...args));
      if (!table || typeof table !== 'object' || OTHER_OWNERS[name] === OTHER_OWNERS.permissions) return table; // the same for everybody
      return new Proxy(table, { get: (_, operation) => (typeof table[operation] !== 'function' ? table[operation]
        : noted(`${name}.${operation}`, ([args]) => (operation.startsWith('create') ? args?.data : args?.where) ?? {}, table[operation].bind(table))) });
    }
  });
}
const OWN = [OWN_CONTEXT.organizationId, OWN_CONTEXT.workosOrgId, OWN_CONTEXT.userId, ...OWN_CONTEXT.subOrganizationIds];

test('a route that stays on the shared client for the organization itself, or for the person, asks with the caller\'s own', async () => {
  const every = { ...REQUESTS, ...ALSO_ASKED };
  const problems = [];
  for (const file of [...STAYS_SHARED[OF_THE_ORGANIZATION], ...STAYS_SHARED[OF_THE_PERSON], ...STAYS_SHARED[OWN_FILTER]]) {
    const code = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    const path = file.replace(/^src\/pages\/api\/|\.js$/g, '');
    const served = [...code.matchAll(/\b(?:prisma|tx|\$raw)\.(\w+)\.\w+\(/g)].map(([, model]) => model).filter(hasOwner);
    if (served.length > 0) problems.push(`${path}: req.db has ${[...new Set(served)].join(', ')}`);
    for (const method of Object.keys(await quietly(() => load(path))).filter((key) => /^[A-Z]+$/.test(key))) {
      const entry = every[`${method} ${path}`];
      if (!entry) { problems.push(`${method} ${path}: no request here`); continue; }
      const values = requestOf(entry);
      const unclear = [];
      const known = new Set([...OWN, ...idsIn(values).map((way) => way.reduce((value, key) => value[key], values))]);
      await send(`${method} ${path}`, values, undefined, undefined, (db) => questioned(db, known, unclear));
      problems.push(...unclear.map((question) => `${method} ${path}: ${question}`));
    }
  }
  assert.deepEqual(problems.sort(), Object.keys(ABOUT_EVERYBODY).sort(), 'Ask with req.orgContext, or through req.db. A question that has to be about everybody goes into ABOUT_EVERYBODY, with the reason');
});

test('a route that takes one step past the filter takes only that one, with the reason next to it', () => {
  for (const file of STAYS_SHARED[ONE_STEP]) {
    const lines = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').split('\n');
    const steps = lines.flatMap((line, at) => (/\$raw\b/.test(line.replace(/\/\/.*$/, '')) ? [at] : []));
    assert.equal(steps.length, 1, file);
    assert.match(lines.slice(Math.max(0, steps[0] - 3), steps[0]).join('\n'), /\/\//, `${file}: say why, in a line above`);
    assert.doesNotMatch(lines.join('\n'), /lib\/prisma(\.js)?['"]/, `${file}: and nothing else on the shared client`);
  }
});

test('and the others that stay there are for the platform owner, or choose the organization', async () => {
  for (const file of STAYS_SHARED[OF_THE_PLATFORM]) assert.equal((await quietly(() => load(file.replace(/^src\/pages\/api\/|\.js$/g, '')))).scope, 'platform', file);
  const choosing = NOT_ASKED[CHOOSES].map((name) => `src/pages/api/${pathOf(name)}.js`);
  assert.deepEqual(STAYS_SHARED[CHOOSES].filter((file) => !choosing.includes(file)), []);
});

const DATABASE_WORDS = 'words of the database';
for (const [name, entry] of Object.entries(REQUESTS)) {
  test(`${name}: a failing database is not quoted in the answer`, async () => {
    const request = Array.isArray(entry) ? entry[0] : entry;
    const { calls } = await send(name, request);
    // An unexpected failure, and a duplicate, which some routes answer on their own
    const failures = [{}, { code: 'P2002' }].flatMap((kind) => Array.from({ length: calls }, (_, i) => ({ at: i + 1, error: Object.assign(new Error(DATABASE_WORDS), kind) })));
    const answers = await quietly(() => Promise.all(failures.map((failure) => send(name, request, failure))));
    const quoted = answers.filter(({ text }) => text.includes(DATABASE_WORDS)).map(({ status, text }) => `${status} ${text.slice(0, 300)}`);
    assert.deepEqual([...new Set(quoted)], [], `${name} sends error.message to the browser. Say in plain words what failed, and log the error`);
  });
}

test('every route behind sign-in is asked for the records of another organization', async () => {
  const folder = new URL('../../src/pages/api/', import.meta.url);
  const paths = readdirSync(folder, { recursive: true }).filter((file) => /\.jsx?$/.test(file)).map((file) => file.replaceAll('\\', '/').replace(/\.jsx?$/, '')).sort();
  const behindSignIn = [];
  for (const path of paths) {
    const route = await quietly(() => load(path));
    // public: no sign-in, so no organization of its own. platform: for the owner of EDWIND, across all organizations
    if (!route || ['public', 'platform'].includes(route.scope)) continue;
    behindSignIn.push(...Object.keys(route).filter((key) => /^[A-Z]+$/.test(key)).map((method) => `${method} ${path}`));
  }
  assert.ok(behindSignIn.length > 300, `only ${behindSignIn.length} found: is this still where the routes are?`);
  const listed = [...Object.keys(REQUESTS), ...Object.values(NOT_ASKED).flat()];
  const missing = behindSignIn.filter((name) => !listed.includes(name));
  assert.equal(missing.length, 0, `
No test asks these for the records of another organization:

${missing.map((name) => `  ${name}`).join('\n')}

What to do, in tests/unit/otherOrganization.test.mjs:
1. Add one line for each to REQUESTS, with every id the route reads (a project is only the example here):

${missing.map((name) => `  '${name}': { projectId: 1301 },`).join('\n')}

   The ids are those of the first organization in tests/helpers/twoOrganizations.mjs (project 1301,
   course 1701, person 'own-person'). A table that is not there yet gets a row in the same file.
2. Run: node --test tests/unit/otherOrganization.test.mjs
   It swaps each id for the other organization's, and expects a refusal and no change.
3. When a swapped id is not refused, the route has to look the record up together with the caller's
   organization: see src/lib/api/orgGuards.js.
A route that names no record at all goes into NOT_ASKED instead, with the reason.
`);
  const gone = listed.filter((name) => !behindSignIn.includes(name));
  assert.deepEqual(gone, [], 'These are listed in tests/unit/otherOrganization.test.mjs, but there is no such route behind sign-in any more. Take them out of REQUESTS or NOT_ASKED');
  assert.deepEqual(listed.filter((name, i) => listed.indexOf(name) !== i), [], 'listed twice');
});
