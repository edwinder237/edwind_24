import { useState, useEffect } from 'react';
import PropTypes from 'prop-types';
import {
  Box,
  Button,
  TextField,
  Stack,
  Typography,
  IconButton,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Accordion,
  AccordionSummary,
  AccordionDetails
} from '@mui/material';
import { ArrowLeftOutlined, DownOutlined } from '@ant-design/icons';
import { CUSTOM_EVENT_DURATIONS } from '../../../utils/constants';
import { APP_COLOR_OPTIONS } from 'constants/eventColors';

const CustomEventForm = ({ onSubmit, onCancel, isSubmitting, theme, onFormStateChange }) => {
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    category: 'Custom',
    duration: 60,
    color: null
  });
  const [errors, setErrors] = useState({});

  const handleChange = (field) => (event) => {
    const value = event.target.value;
    setFormData(prev => ({ ...prev, [field]: value }));

    // Clear error when user types
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: null }));
    }
  };

  const handleColorSelect = (colorValue) => {
    setFormData(prev => ({
      ...prev,
      color: prev.color === colorValue ? null : colorValue
    }));
  };

  const validate = () => {
    const newErrors = {};

    if (!formData.title.trim()) {
      newErrors.title = 'Event title is required';
    } else if (formData.title.length > 100) {
      newErrors.title = 'Title must be 100 characters or less';
    }

    if (formData.description.length > 500) {
      newErrors.description = 'Description must be 500 characters or less';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = () => {
    if (validate()) {
      onSubmit(formData);
    }
  };

  // Notify parent of form state for external submit button
  useEffect(() => {
    if (onFormStateChange) {
      onFormStateChange({ handleSubmit, canSubmit: !!formData.title.trim() });
    }
  }, [formData.title]);

  return (
    <Box>
      {/* Header with back button */}
      <Stack
        direction="row"
        spacing={1}
        sx={{
          alignItems: "center",
          mb: 2
        }}>
        <IconButton
          onClick={onCancel}
          size="small"
          sx={{
            border: `1px solid ${theme.palette.divider}`,
            '&:hover': {
              bgcolor: theme.palette.action.hover
            }
          }}
        >
          <ArrowLeftOutlined style={{ fontSize: 16 }} />
        </IconButton>
        <Typography variant="subtitle1" sx={{
          fontWeight: 600
        }}>
          Create Custom Event
        </Typography>
      </Stack>

      {/* Form fields */}
      <Stack spacing={2.5}>
        {/* Title */}
        <TextField
          label="Event Title"
          value={formData.title}
          onChange={handleChange('title')}
          error={!!errors.title}
          helperText={errors.title}
          required
          fullWidth
          placeholder="Enter event title..."
          size="small"
          slotProps={{
            htmlInput: { maxLength: 100 }
          }}
        />

        {/* Description */}
        <TextField
          label="Description"
          value={formData.description}
          onChange={handleChange('description')}
          error={!!errors.description}
          helperText={errors.description || `${formData.description.length}/500`}
          multiline
          rows={2}
          fullWidth
          placeholder="Add a description (optional)..."
          size="small"
          slotProps={{
            htmlInput: { maxLength: 500 }
          }}
        />

        {/* Duration */}
        <FormControl fullWidth size="small">
          <InputLabel>Duration</InputLabel>
          <Select
            value={formData.duration}
            onChange={handleChange('duration')}
            label="Duration"
          >
            {CUSTOM_EVENT_DURATIONS.map(({ value, label }) => (
              <MenuItem key={value} value={value}>
                {label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        {/* Color Picker (collapsible) */}
        <Accordion
          disableGutters
          elevation={0}
          sx={{
            border: `1px solid ${theme.palette.divider}`,
            borderRadius: 1,
            '&:before': { display: 'none' },
            '&.Mui-expanded': { margin: 0 }
          }}
        >
          <AccordionSummary
            expandIcon={<DownOutlined style={{ fontSize: 12 }} />}
            sx={{
              minHeight: 44,
              '&.Mui-expanded': { minHeight: 44 },
              '& .MuiAccordionSummary-content': { margin: '8px 0' }
            }}
          >
            <Stack direction="row" spacing={1} sx={{
              alignItems: "center"
            }}>
              <Typography variant="body2">
                Custom Color
              </Typography>
              {formData.color && (
                <Box
                  sx={{
                    width: 16,
                    height: 16,
                    borderRadius: 0.5,
                    bgcolor: formData.color,
                    border: `1px solid ${theme.palette.divider}`
                  }}
                />
              )}
              {!formData.color && (
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  (Optional)
                </Typography>
              )}
            </Stack>
          </AccordionSummary>
          <AccordionDetails sx={{ pt: 0 }}>
            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 1
              }}
            >
              {APP_COLOR_OPTIONS.map(({ name, value }) => (
                <Box
                  key={name}
                  onClick={() => handleColorSelect(value)}
                  sx={{
                    width: 32,
                    height: 32,
                    borderRadius: 1,
                    bgcolor: value,
                    cursor: 'pointer',
                    border: formData.color === value
                      ? `3px solid ${theme.palette.mode === 'dark' ? '#fff' : '#000'}`
                      : `1px solid ${theme.palette.divider}`,
                    transition: 'all 0.2s',
                    '&:hover': {
                      transform: 'scale(1.1)',
                      boxShadow: theme.shadows[3]
                    }
                  }}
                  title={name}
                />
              ))}
            </Box>
            {formData.color && (
              <Button
                size="small"
                onClick={() => handleColorSelect(null)}
                sx={{ mt: 1 }}
              >
                Use Default Color
              </Button>
            )}
          </AccordionDetails>
        </Accordion>
      </Stack>

      {/* Action buttons rendered by parent dialog */}
    </Box>
  );
};

CustomEventForm.propTypes = {
  onSubmit: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
  isSubmitting: PropTypes.bool,
  theme: PropTypes.object.isRequired
};

CustomEventForm.defaultProps = {
  isSubmitting: false
};

export default CustomEventForm;
