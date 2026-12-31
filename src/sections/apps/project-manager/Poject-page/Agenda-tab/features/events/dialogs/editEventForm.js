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
