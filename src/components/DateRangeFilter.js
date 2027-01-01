import React, { useState } from 'react';
import { Box, TextField, IconButton } from '@mui/material';
import dayjs from 'dayjs';
import { CalendarOutlined } from '@ant-design/icons';
import loadWhenOpened from 'components/loadWhenOpened';

// The panel with the date pickers only loads when it is opened: the list that shows this button opens sooner.
const DateRangeFilter = loadWhenOpened(() => import('./DateRangeFilterPanel'));

// Main Date Range Filter Button Component
const DateRangeFilterButton = ({ dateRange, onDateRangeChange, sx, ...props }) => {
  const [open, setOpen] = useState(false);
  const [anchorEl, setAnchorEl] = useState(null);

  const handleClick = (event) => {
    setAnchorEl(event.currentTarget);
    setOpen(!open);
  };

  const handleClose = () => {
    setOpen(false);
    setAnchorEl(null);
  };

  const getDisplayText = () => {
    if (dateRange.start || dateRange.end) {
      const startStr = dateRange.start ? dayjs(dateRange.start).format('MMM D') : '';
      const endStr = dateRange.end ? dayjs(dateRange.end).format('MMM D, YYYY') : '';
      
      if (startStr && endStr) {
        return `${startStr} - ${endStr}`;
      } else if (startStr) {
        return `From ${startStr}`;
      } else if (endStr) {
        return `Until ${endStr}`;
      }
    }
    return '';
  };

  const hasDateFilter = dateRange.start || dateRange.end;
  const displayText = getDisplayText();

  return (
    <Box sx={{ position: 'relative', ...sx }} {...props}>
      <TextField
        fullWidth
        size="medium"
        label="Date Range"
        value={displayText}
        onClick={handleClick}
        sx={{
          '& .MuiOutlinedInput-root': {
            cursor: 'pointer',
            '&:hover .MuiOutlinedInput-notchedOutline': {
              borderColor: 'primary.main'
            }
          },
          '& .MuiInputBase-input': {
            cursor: 'pointer',
            fontSize: hasDateFilter ? '0.875rem' : '0.875rem'
          }
        }}
        slotProps={{
          input: {
            readOnly: true,
            endAdornment: (
              <IconButton size="small" onClick={handleClick}>
                <CalendarOutlined />
              </IconButton>
            ),
            style: { cursor: 'pointer' }
          },

          inputLabel: {
            style: { fontWeight: 500 }
          }
        }} />

      {open && (
        <DateRangeFilter
          dateRange={dateRange}
          onDateRangeChange={onDateRangeChange}
          onClose={handleClose}
        />
      )}
    </Box>
  );
};

export default DateRangeFilterButton;
