import { readDay } from '../../../../../../utils/days.js';

/**
 * The agenda's days: one entry per calendar day of the project, with its events.
 * Days without events count too, so a day keeps the same number everywhere it is used.
 */
export const groupEventsByDay = (project, events) => {
  // First, determine the project's date range
  const projectStartDate = project?.startDate ? readDay(project.startDate) : null;
  const projectEndDate = project?.endDate ? readDay(project.endDate) : null;
  const projectDuration = project?.duration || 5; // Default to 5 days if no duration specified

  // Calculate all days in the project range
  const allDays = [];

  // Check multiple possible locations for project dates
  const settings = project?.project_settings;
  const settingsStartDate = settings?.startDate ? readDay(settings.startDate) : null;
  const settingsEndDate = settings?.endDate ? readDay(settings.endDate) : null;

  // Enhanced date validation - check for valid dates (not Unix epoch 0 and not 1969/1970)
  const isValidDate = (date) => {
    if (!date) return false;
    const time = date.getTime();
    const year = date.getFullYear();
    // Reject Unix epoch 0, dates before 2000, and invalid dates
    return time !== 0 && year >= 2000 && !isNaN(time);
  };

  // Prioritize settings dates over project dates since settings dates are more reliable
  if (isValidDate(settingsStartDate) && isValidDate(settingsEndDate)) {
    // Use dates from project settings (most reliable)
    const currentDate = new Date(settingsStartDate);
    while (currentDate <= settingsEndDate) {
      allDays.push(new Date(currentDate));
      currentDate.setDate(currentDate.getDate() + 1);
    }
  } else if (isValidDate(settingsStartDate) && projectDuration) {
    // Use start date from settings + duration from project
    const currentDate = new Date(settingsStartDate);
    for (let i = 0; i < projectDuration; i++) {
      allDays.push(new Date(currentDate));
      currentDate.setDate(currentDate.getDate() + 1);
    }
  } else if (isValidDate(projectStartDate) && isValidDate(projectEndDate)) {
    // Use explicit start and end dates from project (fallback)
    const currentDate = new Date(projectStartDate);
    while (currentDate <= projectEndDate) {
      allDays.push(new Date(currentDate));
      currentDate.setDate(currentDate.getDate() + 1);
    }
  } else if (isValidDate(projectStartDate) && projectDuration) {
    // Use start date + duration from project (fallback)
    const currentDate = new Date(projectStartDate);
    for (let i = 0; i < projectDuration; i++) {
      allDays.push(new Date(currentDate));
      currentDate.setDate(currentDate.getDate() + 1);
    }
  }

  // If we have events but no days calculated yet, use event dates
  if (allDays.length === 0 && events.length > 0) {
    const sortedEvents = [...events].sort((a, b) => new Date(a.start) - new Date(b.start));
    const firstEventDate = new Date(sortedEvents[0].start);
    const lastEventDate = new Date(sortedEvents[sortedEvents.length - 1].start);

    const currentDate = new Date(firstEventDate);
    while (currentDate <= lastEventDate) {
      allDays.push(new Date(currentDate));
      currentDate.setDate(currentDate.getDate() + 1);
    }
  }

  // Final fallback if still no days
  if (allDays.length === 0) {
    // Final fallback: create days based on duration starting from today
    const currentDate = new Date();
    currentDate.setHours(0, 0, 0, 0);
    for (let i = 0; i < projectDuration; i++) {
      allDays.push(new Date(currentDate));
      currentDate.setDate(currentDate.getDate() + 1);
    }
  }

  // Group events by day
  const grouped = {};
  const sortedEvents = [...events].sort((a, b) => new Date(a.start) - new Date(b.start));

  // Check if any events fall outside the calculated date range
  let hasEventsOutsideRange = false;
  const eventDatesOutsideRange = new Set();

  sortedEvents.forEach(event => {
    const eventDate = new Date(event.start);
    const eventDateStr = eventDate.toDateString();
    const isInRange = allDays.some(day => day.toDateString() === eventDateStr);

    if (!isInRange) {
      hasEventsOutsideRange = true;
      eventDatesOutsideRange.add(eventDateStr);
    }
  });

  // If events are outside the calculated range, use event dates instead
  if (hasEventsOutsideRange && sortedEvents.length > 0) {
    // Clear allDays and rebuild from event dates
    allDays.length = 0;

    // Get the date range from events
    const firstEventDate = new Date(sortedEvents[0].start);
    const lastEventDate = new Date(sortedEvents[sortedEvents.length - 1].start);

    // Create days from first to last event date
    const currentDate = new Date(firstEventDate);
    currentDate.setHours(0, 0, 0, 0);

    while (currentDate <= lastEventDate) {
      allDays.push(new Date(currentDate));
      currentDate.setDate(currentDate.getDate() + 1);
    }
  }

  // Initialize all days with empty events array
  allDays.forEach(date => {
    const dayKey = date.toDateString();
    grouped[dayKey] = {
      date: new Date(date),
      events: []
    };
  });

  // Add events to their respective days
  sortedEvents.forEach(event => {
    const date = new Date(event.start);
    const dayKey = date.toDateString();
    if (grouped[dayKey]) {
      grouped[dayKey].events.push(event);
    }
  });

  // Convert to array and add day numbers
  const result = allDays.map((date, index) => {
    const dayKey = date.toDateString();
    const day = grouped[dayKey];
    return {
      ...day,
      dayNumber: index + 1,
      isToday: new Date().toDateString() === dayKey,
      isPast: day.date < new Date() && new Date().toDateString() !== dayKey
    };
  });

  return result;
};
