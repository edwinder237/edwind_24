/**
 * Cross-Domain Event Handlers
 *
 * Tells the person what a change in one tab did in another: "participant added to group and 3 events".
 * Nothing is refreshed here. Each change names what it refreshes itself: see "What a change refreshes"
 * in store/api/projectApi.js.
 */

import eventBus from './EventBus';
import { DomainEvents } from './domainEvents';
import { openSnackbar } from '../reducers/snackbar';

/**
 * Initialize cross-domain event handlers
 * Must be called after store is created
 */
export const initializeCrossDomainHandlers = (store) => {

  // ========== GROUPS → AGENDA EVENTS ========== //

  /**
   * When participant added to group
   * CASCADE: If group is assigned to events, add participant to those events
   */
  eventBus.subscribe(DomainEvents.PARTICIPANT_ADDED_TO_GROUP, (event) => {
    const { cascadeInfo, participant, group } = event.payload;

    // Check if cascade occurred
    if (cascadeInfo?.affectedEvents && cascadeInfo.affectedEvents.length > 0) {
      // Show user notification about cascade
      store.dispatch(openSnackbar({
        open: true,
        message: `Participant added to group and ${cascadeInfo.addedToEventCount} event(s)`,
        variant: 'alert',
        alert: { color: 'success' },
        close: false
      }));
    }
  });

  /**
   * When participant moved between groups
   * CASCADE: Update event enrollment based on old/new group assignments
   */
  eventBus.subscribe(DomainEvents.PARTICIPANT_MOVED_BETWEEN_GROUPS, (event) => {
    const { participant, previousGroup, newGroup } = event.payload;

    // User-friendly notification
    let message = 'Participant group updated successfully';
    if (!previousGroup && newGroup) {
      message = 'Participant added to group and relevant events';
    } else if (previousGroup && !newGroup) {
      message = 'Participant removed from group and events';
    } else {
      message = 'Participant moved between groups, events updated';
    }

    store.dispatch(openSnackbar({
      open: true,
      message,
      variant: 'alert',
      alert: { color: 'success' },
      close: false
    }));
  });

  /**
   * When curriculum assigned to group
   * CASCADE: Update expected modules for events where group is enrolled
   */
  eventBus.subscribe(DomainEvents.CURRICULUM_ASSIGNED_TO_GROUP, (event) => {
    const { group, curriculum } = event.payload;

    store.dispatch(openSnackbar({
      open: true,
      message: 'Curriculum assigned to group, event expectations updated',
      variant: 'alert',
      alert: { color: 'info' },
      close: false
    }));
  });

  // ========== AGENDA → GROUPS EVENTS ========== //

  /**
   * When group enrolled in event (from Agenda tab)
   * CASCADE: All group participants are added to the event
   */
  eventBus.subscribe(DomainEvents.GROUP_ENROLLED_IN_EVENT, (event) => {
    const { group, event: agendaEvent } = event.payload;

    // Notify user about cascade
    const participantCount = group.participants?.length || 0;
    if (participantCount > 0) {
      store.dispatch(openSnackbar({
        open: true,
        message: `${participantCount} participants from group added to event`,
        variant: 'alert',
        alert: { color: 'info' },
        close: false
      }));
    }
  });

  // ========== SETTINGS → OTHER DOMAINS EVENTS ========== //

  /**
   * When project schedule updated
   * CASCADE: May affect events, participants, and groups
   */
  eventBus.subscribe(DomainEvents.PROJECT_SCHEDULE_UPDATED, (event) => {
    const { projectId, scheduleChanges, affectedEvents } = event.payload;

    // Notify user about cascade effects
    if (affectedEvents && affectedEvents.length > 0) {
      store.dispatch(openSnackbar({
        open: true,
        message: `Schedule updated, ${affectedEvents.length} events adjusted`,
        variant: 'alert',
        alert: { color: 'info' },
        close: false
      }));
    }
  });

  /**
   * When instructor added to project
   * CASCADE: Instructor becomes available for event assignments
   */
  eventBus.subscribe(DomainEvents.INSTRUCTOR_ADDED_TO_PROJECT, (event) => {
    const { projectId, instructor } = event.payload;

    store.dispatch(openSnackbar({
      open: true,
      message: `${instructor?.fullName || 'Instructor'} added to project`,
      variant: 'alert',
      alert: { color: 'success' },
      close: false
    }));
  });

  /**
   * When instructor removed from project
   * CASCADE: May affect events where instructor was assigned
   */
  eventBus.subscribe(DomainEvents.INSTRUCTOR_REMOVED_FROM_PROJECT, (event) => {
    const { projectId, instructor, affectedEvents } = event.payload;

    // Warn about cascade effects
    if (affectedEvents && affectedEvents.length > 0) {
      store.dispatch(openSnackbar({
        open: true,
        message: `Instructor removed from project and ${affectedEvents.length} event(s)`,
        variant: 'alert',
        alert: { color: 'warning' },
        close: false
      }));
    }
  });

  /**
   * When project curriculums updated
   * CASCADE: May affect group curriculum assignments
   */
  eventBus.subscribe(DomainEvents.PROJECT_CURRICULUMS_UPDATED, (event) => {
    const { projectId, curriculums } = event.payload;

    store.dispatch(openSnackbar({
      open: true,
      message: 'Project curriculums updated',
      variant: 'alert',
      alert: { color: 'info' },
      close: false
    }));
  });

  /**
   * When project info updated (title, summary, etc.)
   * CASCADE: Update all views showing project info
   */
  eventBus.subscribe(DomainEvents.PROJECT_INFO_UPDATED, (event) => {
    const { projectId, updates } = event.payload;

    // Notify user
    if (updates.title) {
      store.dispatch(openSnackbar({
        open: true,
        message: 'Project title updated',
        variant: 'alert',
        alert: { color: 'success' },
        close: false
      }));
    }
  });

};

/**
 * Helper function to check if cascade should occur
 * Can be used by components to determine if they need to show cascade warnings
 */
export const shouldCascadeToEvents = (group, action) => {
  // If group has events assigned, cascade will occur
  if (group?.event_groups && group.event_groups.length > 0) {
    return true;
  }
  return false;
};

/**
 * Helper function to get affected event count for user notifications
 */
export const getAffectedEventCount = (group) => {
  return group?.event_groups?.length || 0;
};
