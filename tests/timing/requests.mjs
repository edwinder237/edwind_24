// What the timing check asks. Every route here only reads: the connection refuses anything else.
// A new one: the route's path, a name for each request, and the numbers of data.sql, which all follow from each other.

/** The made-up person who asks, of the big customer */
export const PERSON = { userId: 'user-1', organizationId: 'org-1', subOrganizationIds: [50001], isAdmin: true, role: 'admin', permissions: [] };

const COURSE = 100020, CURRICULUM = 100002, CLIENT = 100003;
const get = (query = {}) => ({ method: 'GET', query: Object.fromEntries(Object.entries(query).map(([name, value]) => [name, String(value)])) });
const post = (body) => ({ method: 'POST', body });
/** The same question about a project of 400 people and 300 sessions, and about one of 50 and 25 */
const both = (make) => ({ big: make(of(1, 300)), ordinary: make(of(3100, 25)) });
const of = (n, sessions) => ({ projectId: 100000 + n, groupId: 100000 + n * 10, eventId: 1000001 + n * 1000, participantId: 1000001 + n * 1000, person: `person-${n * 1000 + 1}`, events: Array.from({ length: sessions }, (_, i) => 1000001 + n * 1000 + i) });

export const REQUESTS = {
  'projects/fetchProjects': { all: get() },
  'projects/fetchProjectAgenda': both(({ projectId }) => post({ projectId })),
  'projects/fetchProjectSettings': both(({ projectId }) => post({ projectId })),
  'projects/fetchProjectCurriculums': both(({ projectId }) => post({ projectId })),
  'projects/fetchParticipants': both(({ projectId }) => post({ projectId })),
  'projects/fetchParticipantsDetails': both(({ projectId }) => post({ projectId })),
  'projects/fetchGroupsDetails': both(({ projectId }) => post({ projectId })),
  'projects/fetchEvents': both(({ projectId }) => post({ projectId })),
  'projects/fetchProjectDashboard': both(({ projectId }) => post({ projectId })),
  'projects/training-report-data': both(({ projectId }) => get({ projectId })),
  'projects/trainer-schedule': both(({ projectId, events }) => post({ action: 'preview', projectId, events })),
  'projects/checklist-progress': both(({ projectId }) => get({ projectId })),
  'projects/instructors': both(({ projectId }) => get({ projectId })),
  'projects/[projectId]/topics': both(({ projectId }) => get({ projectId })),
  'events/get-progress': both(({ eventId }) => get({ eventId })),
  'groups/fetch-group-curriculums': both(({ groupId }) => get({ groupId })),
  'groups/calculate-progress': both(({ groupId, projectId }) => post({ groupId, projectId })),
  'score-cards/getProjectAssessments': both(({ projectId }) => get({ projectId })),
  'score-cards/getParticipantScores': both(({ participantId, projectId }) => get({ participantId, projectId })),
  'score-cards/getCourseAssessments': { one: get({ courseId: COURSE }) },
  'score-cards/getCurriculumAssessments': { one: get({ curriculumId: CURRICULUM }) },
  'training-plans/fetch-for-project': both(({ projectId }) => get({ projectId })),
  'training-plans/fetch': { one: get({ curriculumId: CURRICULUM }) },
  'courses/fetchCourses': { all: get() },
  'courses/getCourseDetails': { one: get({ id: COURSE }) },
  'courses/getModulesWithActivities': { one: get({ courseId: COURSE }) },
  'courses/instructors': { one: get({ courseId: COURSE }) },
  'courses/curriculum-assignments': { one: get({ courseId: COURSE }) },
  'courses/course-objectives': { one: get({ courseId: COURSE }) },
  'courses/manage-role-assignments': { one: get({ courseId: COURSE }) },
  'courses/checklist-items': { one: get({ courseId: COURSE }) },
  'curriculums/fetchCurriculums': { all: get() },
  'curriculums/fetchSingle': { one: post({ curriculumId: CURRICULUM }) },
  'curriculums/checklist-items': { one: get({ curriculumId: CURRICULUM }) },
  'curriculum-surveys/list': { one: get({ curriculumId: CURRICULUM }) },
  'supportActivities/getByCurriculum': { one: post({ curriculumId: CURRICULUM }) },
  'supportActivities/getByProject': both(({ projectId }) => post({ projectId })),
  'instructors/fetchInstructors': { all: get() },
  'topics/index': { all: get() },
  'training-recipients/fetchAll': { all: get() },
  'training-recipients/fetchSingle': { one: get({ id: CLIENT }) },
  'participants/fetchSingle': both(({ person }) => get({ participantId: person })),
  'participants/learning-activities': both(({ person, projectId }) => get({ participantId: person, projectId })),
  'search/global': { courses: get({ q: 'Cou' }), people: get({ q: 'B12' }) },
  'training-records/index': { page: get({ page: 1, limit: 50 }) },
  'training-records/summary': { all: get() },
  'training-records/filter-options': { all: get() }
};
