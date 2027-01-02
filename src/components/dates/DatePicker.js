import { DatePicker as MuiDatePicker } from '@mui/x-date-pickers/DatePicker';
import { withFallback } from './fallback';

/** MUI's date picker, or the browser's own date box where it can't be drawn (fallback.js). With views of months and
 * years but not days (a card's end date), a month box. One file per picker, so a page only loads the one it uses. */
export const DatePicker = withFallback(MuiDatePicker, ({ views }) => (views && !views.includes('day') && views.includes('month') ? 'month' : 'date'));
