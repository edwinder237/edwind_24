// project import
import getColors from 'utils/getColors';
import getShadow from 'utils/getShadow';

// ==============================|| OVERRIDES - DATE AND TIME FIELDS ||============================== //

// The date pickers draw their own field since version 8 (sections in place of one <input>). These give it the
// padding, border and focus of the app's other fields (OutlinedInput.js, InputBase.js), so both look the same.
export default function PickersOutlinedInput(theme) {
  const { light } = getColors(theme, 'primary');
  const shadows = getShadow(theme, 'primary');

  return {
    MuiPickersOutlinedInput: {
      styleOverrides: {
        root: {
          paddingLeft: 12,
          '&:hover .MuiPickersOutlinedInput-notchedOutline': {
            borderColor: light
          },
          '&.Mui-focused': {
            boxShadow: shadows,
            '& .MuiPickersOutlinedInput-notchedOutline': {
              border: `1px solid ${light}`
            }
          }
        },
        notchedOutline: {
          borderColor: theme.palette.mode === 'dark' ? theme.palette.grey[200] : theme.palette.grey[300]
        },
        sectionsContainer: {
          padding: '10.5px 0',
          variants: [{ props: { inputSize: 'small' }, style: { padding: '7.5px 0' } }]
        }
      }
    },
    MuiPickersInputBase: {
      styleOverrides: {
        root: {
          '&.MuiPickersInputBase-inputSizeSmall': {
            fontSize: '0.75rem'
          }
        }
      }
    }
  };
}
