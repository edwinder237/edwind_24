/**
 * What the screen "Role Assignments" sends when it saves: every change to the roles of a course and of its
 * modules, as the operations of POST /api/courses/bulk-role-assignments. They are saved together or not at all.
 *
 * A place is { entityType, entityId, saved, chosen, required }:
 *   saved     the assignments as they are saved, [{ id, roleId, isRequired }]
 *   chosen    the Set of the roles ticked
 *   required  the Map of role to "Required"
 */
const changesAt = ({ entityType, entityId, saved, chosen, required }) => {
  const savedRoles = new Set(saved.map(({ roleId }) => roleId));
  const stays = saved.filter(({ roleId }) => chosen.has(roleId));
  return [
    ...saved.filter(({ roleId }) => !chosen.has(roleId)).map(({ id }) => ({ type: 'DELETE', entityType, assignmentId: id })),
    ...[...chosen].filter((roleId) => !savedRoles.has(roleId))
      .map((roleId) => ({ type: 'CREATE', entityType, entityId, roleId, isRequired: required.get(roleId) ?? true })),
    ...stays.filter(({ roleId, isRequired }) => required.has(roleId) && required.get(roleId) !== isRequired)
      .map(({ id, isRequired }) => ({ type: 'UPDATE', entityType, assignmentId: id, isRequired: !isRequired }))
  ];
};

export const roleChanges = (places) => places.flatMap(changesAt);

/** The assignments of a place after the save, from the route's answer [{ operation, result }] */
export const assignmentsAfter = ({ entityType, entityId, saved }, results) => {
  const here = results.filter(({ operation }) => operation.entityType === entityType);
  const changed = new Map(here.filter(({ operation }) => operation.type !== 'CREATE').map(({ operation, result }) => [operation.assignmentId, result]));
  return [
    ...saved.map((assignment) => changed.get(assignment.id) ?? assignment).filter(({ deleted }) => !deleted),
    ...here.filter(({ operation }) => operation.type === 'CREATE' && operation.entityId === entityId).map(({ result }) => result)
  ];
};
