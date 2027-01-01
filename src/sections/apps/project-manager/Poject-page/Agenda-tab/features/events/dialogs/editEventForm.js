/**
 * The edit dialog's form before an event is loaded, and after the dialog closes.
 *
 * The dialog draws once with this form before it loads the event, so every field it reads must be
 * here, with its type: a list as a list.
 */
export function emptyEventForm(color) {
  return {
    title: '',
    description: '',
    eventType: 'other',
    allDay: false,
    location: '',
    instructor: null,
    color,
    backgroundColor: color,
    courseId: null,
    supportActivityId: null,
    selectedGroups: [],
    timezone: null,
    roomId: null,
    deliveryMode: 'in_person',
    meetingLink: ''
  };
}

/** The ids of the groups on an event. */
export const groupIdsOf = (event) => event.event_groups?.map((eg) => eg.groupId || eg.groups?.id).filter(Boolean) ?? [];

/**
 * The groups to send when the event is saved: { selectedGroups }, or nothing when nobody changed them in the form.
 *
 * The server takes the list as the whole list. Who came with a group that isn't on it leaves the session, and
 * their attendance goes too. The form only knows the groups from when it opened, so an unchanged list would undo
 * what somebody else did since then.
 */
export function changedGroups(event, chosen) {
  const before = groupIdsOf(event);
  const isSame = chosen.every((id) => before.includes(id)) && before.every((id) => chosen.includes(id));
  return isSame ? {} : { selectedGroups: chosen };
}
