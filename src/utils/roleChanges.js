/**
 * What the screen "Role Assignments" sends when it saves: every change to the roles of a course and of its
 * modules, as the operations of POST /api/courses/bulk-role-assignments. They are saved together or not at all.
 *
 * Only what somebody changed is sent. The screen ticks the roles of the course for every module, saved there or
 * not: such a tick that nobody touched stays as it is.
 *
 * A place is { entityType, entityId, saved, before, chosen, required }:
 *   saved     the assignments as they are saved, [{ id, roleId, isRequired }]
 *   before    { chosen, required } as the screen showed them at first
 *   chosen    the Set of the roles ticked
 *   required  the Map of role to "Required"
 */
const touchedAt = ({ before, chosen, required }) => [...new Set([...before.chosen, ...chosen])].filter((roleId) =>
  before.chosen.has(roleId) !== chosen.has(roleId) || before.required.get(roleId) !== required.get(roleId));

const changesAt = (place) => {
  const { entityType, entityId, saved, chosen, required } = place;
  return touchedAt(place).flatMap((roleId) => {
    const assignment = saved.find((one) => one.roleId === roleId);
    const isRequired = required.get(roleId) ?? true;
    if (!chosen.has(roleId)) return assignment ? [{ type: 'DELETE', entityType, assignmentId: assignment.id }] : [];
    if (!assignment) return [{ type: 'CREATE', entityType, entityId, roleId, isRequired }];
    return assignment.isRequired === isRequired ? [] : [{ type: 'UPDATE', entityType, assignmentId: assignment.id, isRequired }];
  });
};

/** Whether somebody changed anything, be there something to save or not */
export const isTouched = (places) => places.some((place) => touchedAt(place).length > 0);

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
