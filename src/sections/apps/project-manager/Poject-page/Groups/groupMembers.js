/**
 * Who is in a group, by the person's enrolment in the project.
 *
 * A group member, as the agenda answer gives it, is the membership row with the
 * enrolment inside it: { id, participant: { id: <enrolment id>, participant: <person> } }.
 * The enrolment id is the one the add and remove routes take.
 */

/**
 * The project enrolment id of a group member, or null. A member without the
 * enrolment inside it is a plain membership row, whose participantId is that id.
 */
export function enrolmentIdOf(member) {
  if (member?.participant?.participant) return member.participant.id ?? null;
  return member?.participantId ?? null;
}

/** The project's people who are in no group yet. */
export function unassignedParticipants(groups, participants) {
  const inAGroup = new Set();
  for (const group of groups || []) {
    for (const member of group?.participants || []) {
      const id = enrolmentIdOf(member);
      if (id != null) inAGroup.add(id);
    }
  }
  return (participants || []).filter(person => !inAGroup.has(person.projectParticipantId));
}
