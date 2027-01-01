import { TimePicker as MuiTimePicker } from '@mui/x-date-pickers/TimePicker';
import { withFallback } from './fallback';

/** MUI's time picker, or the browser's own time box where it can't be drawn (fallback.js) */
export const TimePicker = withFallback(MuiTimePicker, () => 'time');
