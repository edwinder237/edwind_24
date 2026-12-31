/**
 * The person a click in an event's attendee list names, as the person panel needs them.
 *
 * A click hands over an attendee entry (with enrolleeId), an enrolment (with the person inside)
 * or the person. The panel goes by the enrolment number (notes, assessments) and the person's own
 * id, so both come from the project's own list: by the enrolment number first, then by the
 * person's id. The clicked record's own id is never taken for an enrolment: in an attendee entry
 * it is the attendance record's. Nothing found: null, and no panel opens.
 *
 * @param {Object|null} clicked
 * @param {Array<{ id: number, participant: Object }>} projectParticipants - The project's enrolments
 * @returns {Object|null} The person for the panel, with projectParticipantId
 */
export function clickedParticipant(clicked, projectParticipants = []) {
  if (!clicked || !Array.isArray(projectParticipants)) return null;
  const byEnrolment = (id) => (id == null ? null : projectParticipants.find((enrolment) => enrolment.id === id));
  const byPerson = (id) => (id == null ? null : projectParticipants.find((enrolment) => enrolment.participant?.id === id));
  const enrolment = byEnrolment(clicked.enrolleeId) || byPerson(clicked.participant?.id) || (clicked.participant ? null : byPerson(clicked.id));
  const person = enrolment?.participant;
  if (!person?.id) return null;
  return {
    id: person.id,
    projectParticipantId: enrolment.id,
    firstName: person.firstName,
    lastName: person.lastName,
    email: person.email,
    phone: person.phone,
    role: person.role,
    participantStatus: person.participantStatus
  };
}
