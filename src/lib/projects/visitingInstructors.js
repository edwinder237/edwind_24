import { ownsRecord } from '../prisma/tenancy.js';

/**
 * A project's instructors, as shown to the project's organization. An instructor whose own
 * record belongs to another organization (an older link) is still listed, by name and email:
 * phone, rate, availability and the rest are that organization's.
 *
 * @param {Object[]} projectInstructors - project_instructors rows with their whole instructor
 * @param {number[]} subOrganizationIds - The caller's sub-organizations
 */
export function withVisitingInstructorsReduced(projectInstructors, subOrganizationIds) {
  return projectInstructors.map((link) => {
    if (!link.instructor) return link;
    const { sub_organizationId: owner, ...instructor } = link.instructor;
    if (ownsRecord(owner, subOrganizationIds)) return { ...link, instructor };
    const { id, firstName, lastName, email } = instructor;
    const nothing = Object.fromEntries(Object.keys(instructor).map((field) => [field, null]));
    return { ...link, instructor: { ...nothing, id, firstName, lastName, email } };
  });
}
