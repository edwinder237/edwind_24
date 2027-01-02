import { MobileDateTimePicker as MuiMobileDateTimePicker } from '@mui/x-date-pickers/MobileDateTimePicker';
import { withFallback } from './fallback';

/** MUI's date-and-time picker, or the browser's own date-and-time box where it can't be drawn (fallback.js) */
export const MobileDateTimePicker = withFallback(MuiMobileDateTimePicker, () => 'datetime');
