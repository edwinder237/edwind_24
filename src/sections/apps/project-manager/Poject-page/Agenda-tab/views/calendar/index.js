// CQRS versions - using RTK Query and entity stores
export { default as FullCalendarMonthView } from './FullCalendarMonthViewCQRS';
export { default as FullCalendarWeekView } from './FullCalendarWeekViewCQRS';
// After the views: by then the calendar has written its style
import '../../utils/noIconFont';

// Legacy fallback (kept for rollback if needed)
// export { default as FullCalendarMonthView } from './FullCalendarMonthView';
// export { default as FullCalendarWeekView } from './FullCalendarWeekView';