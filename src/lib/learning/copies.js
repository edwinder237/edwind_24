/**
 * What a copy of learning content takes from the original: every field of its own. So a field that the
 * database gets later comes along by itself, and nobody has to remember three lists.
 *
 * Each function gets a record with all its fields (a query without `select`) and gives the data for a new one.
 * The links to other records are left out of it: whoever copies says where the copy belongs.
 */

/** Without what belongs to this one record: its number and its dates */
const ownFields = ({ id, cuid, createdAt, lastUpdated, updatedAt, ...fields }) => fields;

/** The data of an activity's copy, without its module */
export const copyOfActivity = ({ moduleId, ...activity }) => ownFields(activity);

/** The data of a module's copy, without its course and its activities */
export const copyOfModule = ({ courseId, activities, ...module }) => ownFields(module);

/** The data of a course's copy, without its modules and checklist. Its versions, and that it was put away, stay behind */
export const copyOfCourse = ({
  modules, course_checklist_items, currentVersionId, draftVersionId, isActive, deletedAt, deletedBy, ...course
}) => ownFields(course);

/** The data of a checklist item's copy, without its course and its module */
export const copyOfChecklistItem = ({ courseId, moduleId, updatedBy, ...item }) => ownFields(item);

/** The data of a support activity's copy, without its curriculum */
export const copyOfSupportActivity = ({ curriculumId, updatedBy, ...activity }) => ownFields(activity);

/** The records to make together with a curriculum's copy: it has the same courses, and support activities of its own */
export const contentOfCurriculum = ({ curriculum_courses, supportActivities }, createdBy) => ({
  curriculum_courses: { create: curriculum_courses.map(({ courseId }) => ({ courseId })) },
  supportActivities: { create: supportActivities.map((activity) => ({ ...copyOfSupportActivity(activity), createdBy })) }
});
