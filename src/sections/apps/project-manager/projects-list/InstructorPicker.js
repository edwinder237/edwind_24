import { useState, useEffect } from 'react';
import PropTypes from 'prop-types';

// material-ui
import {
  Autocomplete,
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
import { knownEmail, placeholderEmail } from 'utils/placeholderEmail';
import { refusalText } from 'utils/refusalText';

const nameOf = (instructor) => (instructor ? `${instructor.firstName} ${instructor.lastName || ''}`.trim() : '');
const wordsOf = (text) => text.trim().replace(/\s+/g, ' ');

// ==============================|| AUTOCOMPLETE - INSTRUCTORS ||============================== //

export default function InstructorPicker({ 
  handleInstructorChange, 
  initialValue = null,
  error = false,
  helperText = ''
}) {
  const [instructors, setInstructors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selectedInstructor, setSelectedInstructor] = useState(initialValue);
  const [text, setText] = useState(nameOf(initialValue));
  const [problem, setProblem] = useState('');
  const [creating, setCreating] = useState(false);

  // Fetch instructors on component mount
  const fetchInstructors = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const response = await axios.get('/api/instructors/fetchInstructors', {
        params: {
          status: 'active'
        }
      });
      setInstructors(response.data);
    } catch (error) {
      console.error('Error fetching instructors:', error);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInstructors();
  }, []);

  // Sync selectedInstructor with initialValue changes
  useEffect(() => {
    setSelectedInstructor(initialValue);
  }, [initialValue]);

  const choose = (instructor) => {
    setProblem('');
    setSelectedInstructor(instructor);
    handleInstructorChange(instructor);
  };

  const inTheList = (name) => instructors.find((instructor) => wordsOf(nameOf(instructor)).toLowerCase() === wordsOf(name).toLowerCase());

  // A new instructor by name only. What was typed stays when that isn't possible, with the reason below it
  const create = async (name) => {
    const [firstName, ...others] = wordsOf(name).split(' ');
    const lastName = others.join(' ');
    if (!lastName) return setProblem('A new instructor needs a first and a last name');

    setCreating(true);
    try {
      const response = await axios.post('/api/instructors/createInstructor', {
        firstName,
        lastName,
        email: placeholderEmail()
      });
      const newInstructor = response.data.data;
      setInstructors(prev => [...prev, newInstructor]);
      choose(newInstructor);
    } catch (error) {
      setProblem(refusalText(error, 'The instructor could not be created. Please try again.'));
    } finally {
      setCreating(false);
    }
  };

  const handleChange = (event, value) => {
    const name = value?.isNew ? value.name : value;
    if (typeof name !== 'string') return choose(value); // one of the list, or nobody
    // "Create" was picked, or the name confirmed with Enter
    const known = inTheList(name);
    if (known) return choose(known);
    if (!creating && name.trim()) create(name);
  };

  const handleInputChange = (event, typed, reason) => {
    // The choice was undone because something else is typed: that stays in the field
    if (reason === 'reset' && !typed) return;
    setText(typed);
    if (reason !== 'input') return;
    setProblem('');
    if (selectedInstructor) choose(null);
  };

  const handleBlur = () => {
    if (selectedInstructor || creating || !text.trim()) return;
    const known = inTheList(text);
    if (known) choose(known);
    else setProblem((shown) => shown || `"${text.trim()}" is not chosen yet. Press Enter to create this instructor, or pick one from the list.`);
  };

  if (loading) {
    return (
      <Stack spacing={1.5}>
        <Skeleton variant="rounded" height={52} animation="wave" sx={{ borderRadius: 1 }} />
        <Stack spacing={0.75} sx={{ px: 1 }}>
          {[80, 60, 45].map((width, i) => (
            <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <Skeleton animation="wave" variant="circular" width={32} height={32} />
              <Box sx={{ flex: 1 }}>
                <Skeleton animation="wave" height={20} width={`${width}%`} />
                <Skeleton animation="wave" height={14} width={`${width - 20}%`} />
              </Box>
            </Box>
          ))}
        </Stack>
      </Stack>
    );
  }

  if (failed) return <NotLoaded what="The instructors" onRetry={fetchInstructors} />;

  return (
    <Autocomplete
      id="instructor-autocomplete"
      options={instructors}
      value={selectedInstructor}
      onChange={handleChange}
      inputValue={text}
      onInputChange={handleInputChange}
      onBlur={handleBlur}
      getOptionLabel={(option) => {
        // Handle string inputs (when user types)
        if (typeof option === 'string') {
          return option;
        }
        // Handle object options (existing instructors)
        if (!option || !option.firstName) return '';
        return `${option.firstName} ${option.lastName || ''}`.trim();
      }}
      isOptionEqualToValue={(option, value) => {
        if (!option || !value) return false;
        return option.id === value.id;
      }}
      filterOptions={(options, params) => {
        const filtered = options.filter(option => {
          if (!option || !option.firstName) return false;
          const fullName = `${option.firstName} ${option.lastName || ''}`.toLowerCase();
          return fullName.includes(params.inputValue.toLowerCase());
        });

        const { inputValue } = params;
        // Suggest the creation of a new value
        const isExisting = options.some((option) => {
          if (!option || !option.firstName) return false;
          const fullName = `${option.firstName} ${option.lastName || ''}`.toLowerCase();
          return inputValue.toLowerCase() === fullName;
        });
        
        if (inputValue !== '' && !isExisting) {
          // Convert to camel case for display in the create option
          const camelCaseName = inputValue.trim()
            .toLowerCase()
            .split(' ')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
            
          filtered.unshift({
            id: 'create-new',
            firstName: camelCaseName,
            lastName: '',
            name: camelCaseName,
            isNew: true
          });
        }

        return filtered;
      }}
      selectOnFocus
      clearOnBlur={false}
      handleHomeEndKeys
      freeSolo
      forcePopupIcon
      slotProps={{ listbox: {
        sx: {
          maxHeight: 250,
          overflow: 'auto',
          '&::-webkit-scrollbar': {
            width: 8
          },
          '&::-webkit-scrollbar-track': {
            bgcolor: 'action.hover',
            borderRadius: 1
          },
          '&::-webkit-scrollbar-thumb': {
            bgcolor: 'divider',
            borderRadius: 1,
            '&:hover': {
              bgcolor: 'action.disabled'
            }
          }
        }
      } }}
      renderOption={(props, option) => {
        if (option.isNew) {
          return (
            <ListItem
              {...props}
              sx={{
                bgcolor: 'rgba(25, 118, 210, 0.08)',
                '&:hover': {
                  bgcolor: 'rgba(25, 118, 210, 0.12)'
                }
              }}
            >
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 32,
                  height: 32,
                  borderRadius: '50%',
                  bgcolor: 'primary.main',
                  color: 'white',
                  fontSize: 18,
                  mr: 1.5
                }}
              >
                +
              </Box>
              <ListItemText
                primary={
                  <Typography
                    variant="body2"
                    sx={{
                      color: "primary.main",
                      fontWeight: 600
                    }}>
                    Create "{option.name}"
                  </Typography>
                }
                secondary="Add new instructor"
                slotProps={{
                  secondary: {
                  sx: { color: 'text.secondary' },
                  variant: 'caption',
                  }
                }}
              />
            </ListItem>
          );
        }

        return (
          <ListItem {...props}>
            <ListItemText
              primary={`${option.firstName} ${option.lastName || ''}`.trim()}
              secondary={knownEmail(option.email) || 'No email'}
              slotProps={{
                primary: { variant: 'body1' },
                secondary: { sx: { color: 'text.secondary' }, variant: 'body2' }
              }} />
          </ListItem>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          placeholder="Select or create instructor"
          error={error || Boolean(problem)}
          helperText={problem || helperText}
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
    />
  );
}

InstructorPicker.propTypes = {
  handleInstructorChange: PropTypes.func.isRequired,
  initialValue: PropTypes.object,
  error: PropTypes.bool,
  helperText: PropTypes.string
};