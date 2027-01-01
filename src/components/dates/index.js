import { Component, useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import TextField from '@mui/material/TextField';
import { useTheme } from '@mui/material/styles';
import { DatePicker as MuiDatePicker } from '@mui/x-date-pickers/DatePicker';
import { TimePicker as MuiTimePicker } from '@mui/x-date-pickers/TimePicker';
import { MobileDateTimePicker as MuiMobileDateTimePicker } from '@mui/x-date-pickers/MobileDateTimePicker';
import { usePickerAdapter } from '@mui/x-date-pickers/hooks';
import { INPUT_TYPE, fromText, toText, whyNot } from './nativeValues';

// The app's date and time boxes. Each is MUI's picker, with the same props; where the browser lacks what the picker
// needs, or the picker fails while drawing, the browser's own date, time or date-and-time box takes its place, with
// the same label, value, limits, error text and the same answer to the screen (nativeValues.js). By feature, never
// by the browser's name. The pickers' code asks for no more than these, which browsers have had for years.

/** What MUI's pickers need from the browser */
export function browserCanDrawPickers(win = typeof window === 'undefined' ? undefined : window) {
  if (!win) return true; // on the server the picker is drawn; the browser decides again
  return typeof win.getSelection === 'function' && typeof win.matchMedia === 'function' &&
    Boolean(win.HTMLElement) && 'isContentEditable' in win.HTMLElement.prototype &&
    typeof win.Intl === 'object' && typeof win.Intl.DateTimeFormat === 'function';
}

/** Catches a picker that fails while drawing, and shows the browser's own box in its place */
class PickerGuard extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('A date box fell back to the browser\'s own:', error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

PickerGuard.propTypes = { fallback: PropTypes.node, children: PropTypes.node };

/** The browser's own box, for a picker of `kind` given `props` (the picker's props) */
export function NativeDateBox({ kind, props }) {
  const adapter = usePickerAdapter();
  const theme = useTheme();
  const { value = null, onChange, onError, label, disabled, readOnly, minDate, maxDate, shouldDisableDate, disablePast,
    disableFuture, name, slotProps = {}, sx, className } = props;
  const field = typeof slotProps.textField === 'function' ? slotProps.textField({}) : (slotProps.textField ?? {});
  const { slotProps: fieldSlots = {}, helperText, error, ...fieldRest } = field;
  const today = adapter.date();
  const lowest = minDate ?? (disablePast ? today : undefined);
  const highest = maxDate ?? (disableFuture ? today : undefined);
  const limits = { kind, minDate: lowest, maxDate: highest, shouldDisableDate };
  const [reason, setReason] = useState(() => whyNot(adapter, value, limits));
  // A value from outside (another box, a reset) is shown as it is
  const text = toText(adapter, value, kind);
  const [typed, setTyped] = useState(text);
  useEffect(() => setTyped(text), [text]);

  const change = (event) => {
    const box = event.target;
    const next = fromText(adapter, box.value, { kind, badInput: Boolean(box.validity?.badInput), previous: value });
    const why = whyNot(adapter, next, limits);
    setTyped(box.value);
    setReason(why);
    if (why !== reason) onError?.(why, next);
    onChange?.(next, { validationError: why });
  };

  return (
    <TextField
      {...fieldRest}
      type={INPUT_TYPE[kind]}
      label={label ?? fieldRest.label}
      name={name ?? fieldRest.name}
      value={typed}
      onChange={change}
      disabled={disabled ?? fieldRest.disabled}
      error={error ?? Boolean(reason)}
      helperText={helperText}
      // The browser draws its own calendar and clock buttons: light ones on the dark theme
      sx={[{ '& input': { colorScheme: theme.palette.mode } }, ...[].concat(sx ?? fieldRest.sx ?? [])]}
      className={className ?? fieldRest.className}
      slotProps={{
        ...fieldSlots,
        inputLabel: { shrink: true, ...fieldSlots.inputLabel },
        htmlInput: {
          min: lowest && kind !== 'time' ? toText(adapter, lowest, kind) || undefined : undefined,
          max: highest && kind !== 'time' ? toText(adapter, highest, kind) || undefined : undefined,
          readOnly,
          ...fieldSlots.htmlInput
        }
      }}
    />
  );
}

NativeDateBox.propTypes = { kind: PropTypes.oneOf(Object.keys(INPUT_TYPE)).isRequired, props: PropTypes.object.isRequired };

/** A picker of `kind`: MUI's, or the browser's own where MUI's can't be drawn */
function withFallback(Picker, kindOf) {
  const DateBox = (props) => {
    // Decided after the first drawing, so the page the server sent and the browser's first drawing are the same
    const [canDraw, setCanDraw] = useState(true);
    useEffect(() => setCanDraw(browserCanDrawPickers()), []);
    const native = <NativeDateBox kind={kindOf(props)} props={props} />;
    if (!canDraw) return native;
    return (
      <PickerGuard fallback={native}>
        <Picker {...props} />
      </PickerGuard>
    );
  };
  DateBox.displayName = `DateBox(${Picker.displayName || Picker.name || 'Picker'})`;
  return DateBox;
}

/** A day; with views of months and years but not days (a card's end date), a month */
export const DatePicker = withFallback(MuiDatePicker, ({ views }) => (views && !views.includes('day') && views.includes('month') ? 'month' : 'date'));
export const TimePicker = withFallback(MuiTimePicker, () => 'time');
export const MobileDateTimePicker = withFallback(MuiMobileDateTimePicker, () => 'datetime');
