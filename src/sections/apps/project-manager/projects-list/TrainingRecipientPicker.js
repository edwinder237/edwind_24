import { useState, useEffect } from 'react';
import PropTypes from 'prop-types';

// material-ui
import {
  TextField,
  Typography,
  Box,
  Skeleton,
  Chip,
  ListItem,
  ListItemText,
  Stack
} from '@mui/material';

// project imports
import axios from 'utils/axios';
import NotLoaded from 'components/NotLoaded';
import EnhancedAutocomplete from 'components/EnhancedAutocomplete';

// ==============================|| AUTOCOMPLETE - TRAINING RECIPIENTS ||============================== //

export default function TrainingRecipientPicker({
  handleTrainingRecipientChange,
  initialValue = null,
  error = false,
  helperText = ''
}) {
  const [trainingRecipients, setTrainingRecipients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selectedRecipient, setSelectedRecipient] = useState(initialValue);

  // Fetch training recipients on component mount
  const fetchTrainingRecipients = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const response = await axios.get('/api/training-recipients/fetchTrainingRecipients');
      setTrainingRecipients(response.data);
    } catch (error) {
      console.error('Error fetching training recipients:', error);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTrainingRecipients();
  }, []);

  const handleChange = (event, value, reason) => {
    if (value && value.isNew) {
      // Instead of creating immediately, pass the new recipient data to parent
      // The parent (AddProject) will handle showing the form
      handleTrainingRecipientChange(value);
    } else {
      // Handle selecting existing option or clearing
      setSelectedRecipient(value);
      handleTrainingRecipientChange(value);
    }
  };

  if (loading) {
    return (
      <Stack spacing={1.5}>
        <Skeleton variant="rounded" height={52} animation="wave" sx={{ borderRadius: 1 }} />
        <Stack spacing={0.75} sx={{ px: 1 }}>
          {[85, 65, 50].map((width, i) => (
            <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <Box sx={{ flex: 1 }}>
                <Skeleton animation="wave" height={20} width={`${width}%`} />
                <Skeleton animation="wave" height={14} width={`${width - 25}%`} />
              </Box>
              <Stack direction="row" spacing={0.5}>
                <Skeleton animation="wave" height={22} width={68} sx={{ borderRadius: 3 }} />
                <Skeleton animation="wave" height={22} width={82} sx={{ borderRadius: 3 }} />
              </Stack>
            </Box>
          ))}
        </Stack>
      </Stack>
    );
  }

  if (failed) return <NotLoaded what="The training recipients" onRetry={fetchTrainingRecipients} />;

  return (
    <EnhancedAutocomplete
      id="training-recipient-autocomplete"
      options={trainingRecipients}
      value={selectedRecipient}
      onChange={handleChange}
      createOptionText="Add new training recipient"
      getOptionLabel={(option) => {
        // Handle string inputs (when user types)
        if (typeof option === 'string') {
          return option;
        }
        // Handle object options (existing recipients)
        return option?.name || '';
      }}
      isOptionEqualToValue={(option, value) => {
        if (!option || !value) return false;
        return option.id === value.id;
      }}
      filterOptions={(options, params) => {
        const filtered = options.filter(option =>
          option.name.toLowerCase().includes(params.inputValue.toLowerCase())
        );

        const { inputValue } = params;
        // Suggest the creation of a new value
        const isExisting = options.some((option) =>
          inputValue.toLowerCase() === option.name.toLowerCase()
        );

        if (inputValue !== '' && !isExisting) {
          // Convert to camel case for display in the create option
          const camelCaseName = inputValue.trim()
            .toLowerCase()
            .split(' ')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');

          filtered.unshift({
            id: 'create-new',
            name: camelCaseName,
            isNew: true
          });
        }

        return filtered;
      }}
      selectOnFocus
      clearOnBlur
      handleHomeEndKeys
      freeSolo
      renderOption={(props, option, { index }) => {
        const isSelected = selectedRecipient?.id === option.id;
        return (
        <ListItem
          {...props}
          sx={{
            bgcolor: isSelected
              ? 'primary.main !important'
              : index % 2 === 0
                ? 'transparent'
                : 'action.hover',
            color: isSelected ? 'primary.contrastText !important' : 'inherit',
            '&:hover': {
              bgcolor: isSelected ? 'primary.dark !important' : 'action.selected'
            },
            '&.Mui-focused': {
              bgcolor: isSelected ? 'primary.dark !important' : 'action.focus'
            },
            '&.MuiAutocomplete-option': {
              bgcolor: isSelected ? 'primary.main !important' : undefined
            },
            '&.MuiAutocomplete-option[aria-selected="true"]': {
              bgcolor: 'primary.main !important',
              color: 'primary.contrastText !important'
            },
            '&.MuiAutocomplete-option.Mui-focused': {
              bgcolor: isSelected ? 'primary.dark !important' : 'action.focus'
            }
          }}
          secondaryAction={
            option._count && (
              <Stack direction="row" spacing={1}>
                {option._count.projects !== undefined && (
                  <Chip
                    label={`${option._count.projects} project${option._count.projects !== 1 ? 's' : ''}`}
                    size="small"
                    color={option._count.projects > 0 ? 'primary' : 'default'}
                    variant={option._count.projects > 0 ? 'filled' : 'outlined'}
                  />
                )}
                {option._count.participants !== undefined && (
                  <Chip
                    label={`${option._count.participants} participant${option._count.participants !== 1 ? 's' : ''}`}
                    size="small"
                    color={option._count.participants > 0 ? 'secondary' : 'default'}
                    variant={option._count.participants > 0 ? 'filled' : 'outlined'}
                  />
                )}
              </Stack>
            )
          }
        >
          <ListItemText
            primary={option.name}
            secondary={option.description}
              slotProps={{
                primary: {
              variant: 'body1'
                },

                secondary: {
              variant: 'body2',
              noWrap: true
                }
              }} />
        </ListItem>
      );
      }}
      renderValue={() => {
        // Since this is single select, we don't need this
        return null;
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          placeholder="Select or create training recipient"
          error={error}
          helperText={helperText}
          slotProps={{
            ...params.slotProps,
            input: {
            ...params.slotProps.input,
            },

            htmlInput: {
            ...params.slotProps.htmlInput,
            onChange: (e) => {
              // Convert to camel case in real-time
              const camelCaseValue = e.target.value
                .toLowerCase()
                .split(' ')
                .map(word => word.charAt(0).toUpperCase() + word.slice(1))
                .join(' ');

              // Update the input value
              e.target.value = camelCaseValue;

              // Call the original onChange if it exists
              if (params.slotProps.htmlInput.onChange) {
                params.slotProps.htmlInput.onChange(e);
              }
            }
            }
          }} />
      )}
      sx={{
        '& .MuiOutlinedInput-root': {
          p: 1
        },
        '& .MuiAutocomplete-tag': {
          bgcolor: 'primary.lighter',
          border: '1px solid',
          borderColor: 'primary.light',
          '& .MuiSvgIcon-root': {
            color: 'primary.main',
            '&:hover': {
              color: 'primary.dark'
            }
          }
        }
      }}
    />
  );
}

TrainingRecipientPicker.propTypes = {
  handleTrainingRecipientChange: PropTypes.func.isRequired,
  initialValue: PropTypes.object,
  error: PropTypes.bool,
  helperText: PropTypes.string
};
