import PropTypes from 'prop-types';

// material-ui
import { FormControl, TextField } from '@mui/material';
import { DatePicker, LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';

// third-party
import { format } from 'date-fns';

// A table column filtered by a day. Kept apart from utils/react-table.js, which every table loads: the date
// pickers then reach only the pages that use this filter (none today).

export function DateColumnFilter({ column: { filterValue, Header, setFilter } }) {
  return (
    <FormControl sx={{ width: '100%' }}>
      <LocalizationProvider dateAdapter={AdapterDateFns}>
        <DatePicker
          format="dd/MM/yyyy"
          value={filterValue || null}
          onChange={(newValue) => {
            let formatDateFn = undefined;
            try {
              formatDateFn = format(newValue, 'M/d/yyyy');
            } catch (error) {
              formatDateFn = undefined;
            }
            setFilter(formatDateFn || undefined);
          }}
          renderInput={(params) => <TextField name={Header} {...params} placeholder={`Select ${Header}`} />}
        />
      </LocalizationProvider>
    </FormControl>
  );
}

DateColumnFilter.propTypes = {
  column: PropTypes.object
};
