// Two organizations with the same records, for tests that swap the ids of a request.
// Every id of the first is a number from 1000 to 1999 or a text starting with "own-"; the other
// organization has a twin for each: the number plus SHIFT, or the same text with "foreign-".
// Every text of the other organization holds the word "foreign", so a test can find it in an answer.
// No record of one organization is linked to a record of the other.
import { withDefaults } from './schemaDb.mjs';

export const SHIFT = 7_000_000;
export const DAY = '2027-01-05';

function organization(shift, who) {
  const n = (id) => id + shift;
  const text = (words) => `${who} ${words}`;
  const key = (name) => `${who.toLowerCase()}-${name}`;
  const at = (time, day = DAY) => new Date(`${day}T${time}:00Z`);
  const main = { sub_organizationId: n(1001) };
  const by = { createdBy: key('user'), updatedBy: key('user') };
  const user = (name, sub, role) => ({
    user: { id: key(name), workos_user_id: key(`workos-${name}`), firstName: who, lastName: name, name: text(name), email: `${key(name)}@example.test`, sub_organizationId: n(sub), info: {}, isActive: true },
    membership: { id: key(`member-${name}`), userId: key(name), organizationId: key('org'), workos_membership_id: key(`workos-member-${name}`), workos_role: role, status: 'active', updatedAt: at('00:00', '2026-01-05') }
  });
  const users = [user('user', 1001, 'admin'), user('user-2', 1001, 'member')];
  const person = (name, extra = {}) => ({ id: key(name), firstName: who, lastName: name, email: `${key(name)}@example.test`, notes: text('note'), participantStatus: 'active', credentials: { login: text('login') }, profilePrefs: {}, sub_organization: n(1001), roleId: n(1201), trainingRecipientId: n(1101), ...extra });
  return {
    organizations: [{ id: key('org'), title: text('organization'), workos_org_id: key('workos-org') }],
    sub_organizations: [{ id: n(1001), title: text('sub'), organizationId: key('org') }, { id: n(1002), title: text('second sub'), organizationId: key('org') }],
    user: users.map((entry) => entry.user),
    organization_memberships: users.map((entry) => entry.membership),
    user_role_assignments: [{ id: n(1011), userId: key('user-2'), roleId: 1, organizationId: key('org'), assignedBy: key('user'), isActive: true }],
    user_permission_overrides: [{ id: n(1012), userId: key('user-2'), organizationId: key('org'), permissionId: 1, isEnabled: true, updatedBy: key('user') }],
    organization_role_overrides: [{ id: n(1013), organizationId: key('org'), roleId: 1, permissionId: 1, isEnabled: true, updatedBy: key('user') }],
    training_recipients: [{ id: n(1101), name: text('recipient'), ...main }, { id: n(1102), name: text('unused recipient'), ...main }],
    sub_organization_participant_role: [1201, 1202, 1203].map((id) => ({ id: n(id), title: text(`role ${id}`), isActive: true, ...main, ...by })),
    participants: [person('person'), person('person-2'), person('person-3')],
    projects: [
      { id: n(1301), cuid: key('cuid'), title: text('project'), projectStatus: 'scheduled', language: 'en', trainingRecipientId: n(1101), CreatedBy: key('user'), ...main },
      { id: n(1302), cuid: key('cuid-2'), title: text('second project'), projectStatus: 'scheduled', trainingRecipientId: n(1101), CreatedBy: key('user'), ...main }
    ],
    project_settings: [{ id: n(1311), projectId: n(1301), startDate: at('00:00'), endDate: new Date('2027-03-01T00:00:00Z'), startOfDayTime: '09:00', endOfDayTime: '17:00', lunchTime: '12:00-13:00', timezone: 'UTC', workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] }],
    project_participants: [
      { id: n(1401), projectId: n(1301), participantId: key('person'), status: 'active' },
      { id: n(1402), projectId: n(1301), participantId: key('person-2'), status: 'active' }
    ],
    instructors: [1501, 1502, 1503].map((id) => ({ id: n(id), firstName: who, lastName: `instructor ${id}`, email: `${key(`instructor-${id}`)}@example.test`, phone: text('phone'), ...main })),
    project_instructors: [{ id: n(1511), projectId: n(1301), instructorId: n(1501), instructorType: 'main' }],
    topics: [{ id: n(1601), title: text('topic'), isActive: true, ...main }, { id: n(1602), title: text('unused topic'), isActive: true, ...main }],
    course_topics: [{ id: n(1603), courseId: n(1701), topicId: n(1601) }],
    curriculum_topics: [{ id: n(1604), curriculumId: n(1801), topicId: n(1601) }],
    project_topics: [{ id: n(1611), projectId: n(1301), topicId: n(1601) }],
    parking_lot_items: [{ id: n(1621), projectId: n(1301), title: text('item'), type: 'issue', status: 'open', priority: 'medium' }],
    courses: [{ id: n(1701), title: text('course'), isActive: true, ...main }, { id: n(1702), title: text('unused course'), isActive: true, ...main }],
    course_instructors: [{ id: n(1705), courseId: n(1701), instructorId: n(1503), role: 'main' }],
    course_versions: [{ id: n(1706), courseId: n(1701), version: '1.0', status: 'published', title: text('version') }, { id: n(1707), courseId: n(1702), version: '1.1', status: 'draft', title: text('draft') }],
    modules: [{ id: n(1711), title: text('module'), courseId: n(1701), moduleOrder: 1 }],
    activities: [{ id: n(1721), title: text('activity'), moduleId: n(1711), duration: 60, ActivityOrder: 1 }],
    module_versions: [{ id: n(1708), moduleId: n(1711), courseVersionId: n(1706), version: '1.0', title: text('module version') }],
    activity_versions: [{ id: n(1714), activityId: n(1721), moduleVersionId: n(1708), version: '1.0', title: text('activity version') }],
    version_changelogs: [{ id: n(1709), courseVersionId: n(1706), changeType: 'major', changeCategory: 'content', description: text('change'), entityType: 'course', entityId: n(1701) }],
    course_audit_logs: [{ id: n(1710), courseId: n(1701), entityType: 'course', entityId: n(1701), actionType: 'update', changedByName: text('name') }],
    course_tags: [{ id: n(1713), courseId: n(1701), tagId: 1, ...main }],
    course_objectives: [{ id: n(1731), courseId: n(1701), objective: text('objective') }],
    module_objectives: [{ id: n(1732), moduleId: n(1711), objective: text('objective') }],
    course_participant_roles: [{ id: n(1741), courseId: n(1701), roleId: n(1201), isRequired: true }],
    module_participant_roles: [1201, 1203].map((role, index) => ({ id: n(1742 + index), moduleId: n(1711), roleId: n(role), isRequired: true })),
    course_checklist_items: [{ id: n(1751), title: text('course item'), courseId: n(1701), participantOnly: false }],
    course_assessments: [{ id: n(1761), courseId: n(1701), title: text('assessment'), maxScore: 100, passingScore: 70, isActive: true, allowRetakes: true, scoreStrategy: 'latest', createdBy: key('user') }, { id: n(1765), courseId: n(1701), title: text('assessment without scores'), maxScore: 100, passingScore: 70, isActive: true, createdBy: key('user') }],
    participant_assessment_scores: [{ id: n(1762), courseAssessmentId: n(1761), participantId: n(1401), instructorId: n(1501), attemptNumber: 1, scoreEarned: 50, scoreMaximum: 100, scorePercentage: 50, passed: false, isCurrent: true, feedback: text('feedback'), assessmentDate: at('10:00'), createdBy: key('user') }],
    curriculum_assessment_config: [{ id: n(1763), curriculumId: n(1801), courseAssessmentId: n(1761), isActive: true, createdBy: key('user') }],
    project_assessment_config: [{ id: n(1764), projectId: n(1301), courseAssessmentId: n(1761), isActive: true, createdBy: key('user') }],
    curriculums: [{ id: n(1801), title: text('curriculum'), ...main }, { id: n(1802), title: text('unused curriculum'), ...main }],
    curriculum_courses: [{ id: n(1805), curriculumId: n(1801), courseId: n(1701) }],
    project_curriculums: [{ id: n(1806), projectId: n(1301), curriculumId: n(1801) }],
    supportActivities: [{ id: n(1811), title: text('welcome'), curriculumId: n(1801) }],
    curriculum_checklist_items: [{ id: n(1812), title: text('curriculum item'), curriculumId: n(1801) }],
    project_curriculum_checklist_progress: [{ id: n(1824), projectId: n(1301), checklistItemId: n(1812), completed: false }],
    curriculum_surveys: [{ id: n(1813), curriculumId: n(1801), title: text('survey'), isActive: true, status: 'active' }],
    project_course_checklist_progress: [{ id: n(1821), projectId: n(1301), checklistItemId: n(1751), completed: false }],
    project_participants_course_checklist_progress: [{ id: n(1822), projectId: n(1301), participantId: n(1401), checklistItemId: n(1751), completed: true, notes: text('tick') }],
    courses_enrollee_progress: [{ id: n(1823), courseId: n(1701), enrolleeId: n(1401), completed: false }],
    training_plans: [{ id: n(1831), title: text('plan'), curriculumId: n(1801), projectId: n(1301), totalDays: 1, status: 'draft', createdBy: key('user') }],
    training_plan_days: [{ id: n(1832), trainingPlanId: n(1831), dayNumber: 1 }],
    training_plan_modules: [{ id: n(1833), trainingPlanDayId: n(1832), customDuration: 60, moduleOrder: 1, courseId: n(1701), moduleId: n(1711) }],
    rooms: [{ id: n(1851), name: text('room'), trainingRecipientId: n(1101), isActive: true, createdBy: key('user') }],
    organization_tools: [{ id: n(1861), name: text('tool'), isActive: true, ...main }],
    toolAccesses: [{ id: n(1862), tool: text('tool'), username: text('login'), accessCode: text('code'), participantId: key('person'), organizationToolId: n(1861), isActive: true }],
    groups: [1901, 1902].map((id) => ({ id: n(id), groupName: text(`group ${id}`), projectId: n(1301), chipColor: '#111111' })),
    group_participants: [{ id: n(1905), groupId: n(1901), participantId: n(1401) }],
    group_curriculums: [{ id: n(1906), groupId: n(1901), curriculumId: n(1801), isActive: true }],
    events: [1951, 1952, 1953].map((id) => ({ id: n(id), title: text(`event ${id}`), projectId: n(1301), courseId: n(1701), eventType: 'course', roomId: n(1851), timezone: 'UTC', allDay: false, start: at('09:00'), end: at('10:00') })),
    event_groups: [{ id: n(1955), eventsId: n(1951), groupId: n(1901) }, { id: n(1958), eventsId: n(1953), groupId: n(1901) }],
    event_module_progress: [{ id: n(1974), eventId: n(1953), moduleId: n(1711), completed: false }],
    event_activity_progress: [{ id: n(1975), eventId: n(1953), activityId: n(1721), completed: false }],
    event_instructors: [{ id: n(1956), eventId: n(1951), instructorId: n(1501), role: 'main' }],
    event_attendees: [{ id: n(1957), eventsId: n(1951), enrolleeId: n(1401), attendance_status: 'scheduled' }],
    daily_training_notes: [{ id: n(1961), projectId: n(1301), date: at('00:00'), sessionNotes: text('session notes'), keyHighlights: [], challenges: [] }],
    daily_focus: [{ id: n(1962), projectId: n(1301), date: at('00:00'), focus: text('focus'), createdBy: key('user') }],
    project_needs_analysis: [{ id: n(1963), projectId: n(1301), problemStatement: text('problem') }],
    notifications: [{ id: n(1971), type: 'project', title: text('notice'), message: text('message'), isRead: false, ...main }],
    email_logs: [{ id: n(1972), projectId: n(1301), recipientEmail: `${key('person')}@example.test`, subject: text('subject'), emailType: 'survey', ...main }],
    subscriptions: [{ id: n(1991), organizationId: key('org'), planId: 'professional', status: 'active', currentPeriodStart: at('00:00'), currentPeriodEnd: new Date('2027-02-05T00:00:00Z'), stripeCustomerId: key('customer'), stripeSubscriptionId: key('subscription') }],
    calendar_event_mappings: [{ id: n(1982), eventId: n(1953), integrationId: n(1981), externalEventId: text('entry') }],
    calendar_integrations: [{ id: n(1981), userId: key('user'), provider: 'google', accessToken: text('token'), refreshToken: text('token'), isActive: true }]
  };
}

/** The rows of both organizations, table by table, with what belongs to neither */
export function twoOrganizations() {
  const own = organization(0, 'Own');
  const foreign = organization(SHIFT, 'Foreign');
  return {
    ...Object.fromEntries(Object.keys(own).map((table) => [table, withDefaults(table, [...own[table], ...foreign[table]])])),
    subscription_plans: ['essential', 'professional', 'enterprise'].map((planId, i) => ({ id: i + 1, planId, name: planId, isActive: true, isPublic: true, features: [], resourceLimits: {}, stripeProductId: `product-${planId}`, stripePriceId: `price-${planId}`, stripeAnnualPriceId: `annual-${planId}` })),
    system_roles: [{ id: 1, slug: 'manager', name: 'Manager', hierarchyLevel: 2, isActive: true }],
    permissions: [{ id: 1, key: 'projects:read', name: 'Read', resource: 'projects', action: 'read', category: 'projects', isActive: true }]
  };
}

/** What a signed-in admin of the first organization brings to a route */
export const OWN_CONTEXT = Object.freeze({ userId: 'own-workos-user', organizationId: 'own-org', workosOrgId: 'own-workos-org', subOrganizationIds: [1001, 1002], isAdmin: true, role: 'admin', permissions: ['*'] });

/** The same value in the other organization, or undefined when it is not an id */
export function twinOf(value) {
  if (typeof value === 'number') return value >= 1000 && value < 2000 ? value + SHIFT : undefined;
  if (typeof value !== 'string') return undefined;
  if (/^1\d{3}$/.test(value)) return String(Number(value) + SHIFT);
  return value.startsWith('own-') ? value.replace('own-', 'foreign-') : undefined;
}
