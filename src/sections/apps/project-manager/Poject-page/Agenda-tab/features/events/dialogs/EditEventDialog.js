import React, { useState, useEffect, useMemo } from 'react';
import {
  Dialog,
  Box,
  Typography,
  TextField,
  Button,
  Stack,
  Grid,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Autocomplete,
  Switch,
  FormControlLabel,
  Divider,
  IconButton,
  useTheme,
  alpha,
  Avatar,
  ToggleButton,
  ToggleButtonGroup,
  Chip
} from '@mui/material';
import {
  Close,
  Save,
  School,
  Support,
  Event as EventIcon,
  Delete,
  LocationOn,
  Videocam,
  Link as LinkIcon
} from '@mui/icons-material';
import MainCard from 'components/MainCard';
import DeleteCard from 'components/cards/DeleteCard';
import { useDispatch } from 'store';
import { useGetProjectAgendaQuery } from 'store/api/projectApi';
import { eventCommands } from 'store/commands';
import { APP_COLOR_OPTIONS } from 'constants/eventColors';
import { useDateTimeRangeInput } from 'hooks/useTimeRangeInput';
import useAgendaClock from 'hooks/useAgendaClock';
import { placeName, projectZone } from 'utils/projectZone';
import TimezoneSelect from 'components/TimezoneSelect';
import { knownEmail } from 'utils/placeholderEmail';
import AttendanceStats from '../../participants/components/AttendanceStats';
import { changedGroups, emptyEventForm, groupIdsOf } from './editEventForm';
import { ATTENDANCE_STATUS_CHOICES } from 'constants';

const EditEventDialog = ({ open, onClose, event, project }) => {
  const theme = useTheme();
  const dispatch = useDispatch();
  const clock = useAgendaClock();
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [optimisticAttendees, setOptimisticAttendees] = useState([]);
  const [updatingParticipantId, setUpdatingParticipantId] = useState(null);

  // Track if dialog was ever opened to prevent premature data loading
  const [wasOpened, setWasOpened] = useState(false);

  // DateTime range hook with validation
  const {
    startDateTime,
    endDateTime,
    setStartDateTime,
    setEndDateTime,
    reset: resetDateTimes,
    endTimeError,
    endTimeHelperText,
    canSave: canSaveDateTime,
    _setStartRaw,
    _setEndRaw
  } = useDateTimeRangeInput({ minDurationMinutes: 60 });

  useEffect(() => {
    if (open && event?.id) {
      setWasOpened(true);
    }
  }, [open, event?.id]);

  // CQRS: Fetch agenda data using RTK Query (includes instructors, curriculums)
  // IMPORTANT: We subscribe to the query but DO NOT trigger any network requests
  // The data should already be cached from parent components (AgendaTimeline, etc.)
  // This prevents triggering Redux updates that would cause parent re-renders
  const {
    data: agendaData
  } = useGetProjectAgendaQuery(
    project?.id,
    {
      skip: !project?.id || !wasOpened,
      refetchOnMountOrArgChange: false,
      refetchOnFocus: false,
      refetchOnReconnect: false,
      // Use selectFromResult to prevent re-renders when data doesn't change
      selectFromResult: (result) => ({
        data: result.data
      })
    }
  );

  // Extract data from CQRS query - use cached data from Redux store
  const curriculums = agendaData?.curriculums || [];
  const projectInstructors = agendaData?.instructors || [];
  const availableRooms = agendaData?.rooms || [];

  // Extract all courses from curriculums with proper nesting
  const availableCourses = useMemo(() => {
    if (!curriculums || curriculums.length === 0) {
      return [];
    }
    
    const courses = [];
    curriculums.forEach(projectCurriculum => {
      // Navigate through the nested structure: project_curriculums -> curriculum -> curriculum_courses -> course
      const curriculum = projectCurriculum.curriculum;
      if (curriculum && curriculum.curriculum_courses) {
        curriculum.curriculum_courses.forEach(curriculumCourse => {
          if (curriculumCourse.course) {
            const course = curriculumCourse.course;
            courses.push({
              ...course,
              curriculumTitle: curriculum.title,
              curriculumId: curriculum.id,
              displayName: `${course.title}${course.version ? ` v${course.version}` : ''} (${curriculum.title})`
            });
          }
        });
      }
    });
    
    return courses;
  }, [curriculums]);
  
  // Form state (start/end handled by useDateTimeRangeInput hook)
  const [formData, setFormData] = useState(() => emptyEventForm(theme.palette.primary.main));

  // Use standard color options from constants
  const colorOptions = APP_COLOR_OPTIONS;

  // Event type options
  const eventTypeOptions = [
    { value: 'course', label: 'Course', icon: <School />, color: theme.palette.primary.main },
    { value: 'supportActivity', label: 'Support Activity', icon: <Support />, color: theme.palette.info.main },
    { value: 'meeting', label: 'Meeting', icon: <EventIcon />, color: theme.palette.secondary.main },
    { value: 'break', label: 'Break', icon: <EventIcon />, color: theme.palette.warning.main },
    { value: 'other', label: 'Other', icon: <EventIcon />, color: theme.palette.grey[600] }
  ];

  // Get real instructors from project data
  const availableInstructors = useMemo(() => {
    if (!projectInstructors || projectInstructors.length === 0) {
      return [];
    }

    const instructors = projectInstructors
      .filter(pi => pi?.instructor) // Safety check
      .map(pi => ({
        id: pi.instructor.id,
        name: `${pi.instructor.firstName} ${pi.instructor.lastName}`,
        email: knownEmail(pi.instructor.email),
        instructorType: pi.instructorType,
        phone: pi.instructor.phone,
        expertise: pi.instructor.expertise
      }));

    return instructors;
  }, [projectInstructors]);

  // Find the main lead instructor for defaulting
  const defaultInstructor = useMemo(() => {
    if (!availableInstructors || availableInstructors.length === 0) return null;
    
    // Look for lead instructor or fallback to first instructor
    const leadInstructor = availableInstructors.find(instructor => 
      instructor.instructorType === 'lead' || instructor.instructorType === 'primary'
    );
    
    return leadInstructor || availableInstructors[0] || null;
  }, [availableInstructors]);

  // All project groups for group multi-select
  const projectGroups = useMemo(() => agendaData?.groups || [], [agendaData?.groups]);

  // All project participants for add-participant autocomplete
  const projectParticipants = useMemo(() => agendaData?.participants || [], [agendaData?.participants]);

  // Current attendees - deduplicated and sorted by name
  const currentAttendees = useMemo(() => {
    const deduped = optimisticAttendees.filter((attendee, index, self) =>
      index === self.findIndex(a => a.enrolleeId === attendee.enrolleeId)
    );
    return deduped.sort((a, b) => {
      const aName = `${a.enrollee?.participant?.firstName || ''} ${a.enrollee?.participant?.lastName || ''}`.trim().toLowerCase();
      const bName = `${b.enrollee?.participant?.firstName || ''} ${b.enrollee?.participant?.lastName || ''}`.trim().toLowerCase();
      return aName.localeCompare(bName);
    });
  }, [optimisticAttendees]);

  // Attendance statistics for summary display
  const attendanceStats = useMemo(() => ({
    scheduled: currentAttendees.filter(a => a.attendance_status === 'scheduled').length,
    present: currentAttendees.filter(a => a.attendance_status === 'present').length,
    absent: currentAttendees.filter(a => a.attendance_status === 'absent').length,
    late: currentAttendees.filter(a => a.attendance_status === 'late').length,
    total: currentAttendees.length
  }), [currentAttendees]);

  // Participants available to add (not already enrolled)
  const availableParticipantsToAdd = useMemo(() => {
    const enrolledIds = new Set(currentAttendees.map(a => a.enrolleeId));
    return projectParticipants.filter(pp => !enrolledIds.has(pp.id));
  }, [projectParticipants, currentAttendees]);

  // Initialize form data when event changes
  useEffect(() => {
    if (event && open) {
      // Extract courseId from event or course object
      const courseId = event.courseId || event.course?.id || null;

      // Use event instructor or default to main lead instructor
      const instructorToUse = event.instructor || defaultInstructor;

      // Initialize datetime values using raw setters (no auto-adjustment on init)
      _setStartRaw(clock.typedOf(event.start));
      _setEndRaw(clock.typedOf(event.end));

      setFormData({
        title: event.title || '',
        description: event.description || '',
        eventType: event.eventType || 'other',
        allDay: event.allDay || false,
        location: event.location || event.extendedProps?.location || '',
        instructor: instructorToUse,
        color: event.color || theme.palette.primary.main,
        backgroundColor: event.backgroundColor || event.color || theme.palette.primary.main,
        courseId: courseId,
        supportActivityId: event.supportActivityId || null,
        selectedGroups: groupIdsOf(event),
        timezone: event.timezone || project?.project_settings?.timezone || 'UTC',
        roomId: event.roomId || null,
        deliveryMode: event.deliveryMode || 'in_person',
        meetingLink: event.meetingLink || ''
      });

      // Initialize optimistic attendees from event data
      setOptimisticAttendees(event.event_attendees || []);
    }
  }, [event, open, theme.palette.primary.main, defaultInstructor, clock, _setStartRaw, _setEndRaw]);

  const handleInputChange = (field, value) => {
    setFormData(prev => {
      const updated = { ...prev, [field]: value };
      // Clear irrelevant fields when switching delivery mode
      if (field === 'deliveryMode') {
        if (value === 'remote') {
          updated.location = '';
          updated.roomId = null;
        } else if (value === 'in_person') {
          updated.meetingLink = '';
        }
      }
      return updated;
    });
  };

  const handleColorChange = (newColor) => {
    setFormData(prev => ({
      ...prev,
      color: newColor,
      backgroundColor: newColor
    }));
  };

  const handleEventTypeChange = (newType) => {
    const typeConfig = eventTypeOptions.find(option => option.value === newType);
    setFormData(prev => ({
      ...prev,
      eventType: newType,
      color: typeConfig?.color || theme.palette.primary.main,
      backgroundColor: typeConfig?.color || theme.palette.primary.main,
      // Keep courseId if still course type, otherwise clear it
      courseId: newType === 'course' ? prev.courseId : null,
      supportActivityId: newType === 'supportActivity' ? prev.supportActivityId : null
    }));
  };

  // Immediate operation: Add individual participant to event
  const handleAddParticipant = async (projectParticipant) => {
    if (!event?.id || !projectParticipant) return;
    setUpdatingParticipantId(projectParticipant.id);
    try {
      await dispatch(eventCommands.addParticipantToEvent({
        eventId: parseInt(event.id),
        participantId: projectParticipant.id,
        attendanceStatus: 'scheduled',
        projectId: project?.id
      })).unwrap();
      // Optimistic update - append to local attendees
      setOptimisticAttendees(prev => [...prev, {
        id: `temp-${Date.now()}`,
        enrolleeId: projectParticipant.id,
        attendance_status: 'scheduled',
        enrollee: {
          id: projectParticipant.id,
          participantId: projectParticipant.participantId,
          status: projectParticipant.status,
          participant: projectParticipant.participant
        }
      }]);
    } catch (error) {
      console.error('Failed to add participant:', error);
    } finally {
      setUpdatingParticipantId(null);
    }
  };

  // Immediate operation: Remove participant from event
  const handleRemoveParticipant = async (enrolleeId) => {
    if (!event?.id) return;
    setUpdatingParticipantId(enrolleeId);
    try {
      await dispatch(eventCommands.removeParticipantFromEvent({
        eventId: parseInt(event.id),
        participantId: enrolleeId,
        projectId: project?.id
      })).unwrap();
      // Optimistic update - remove from local attendees
      setOptimisticAttendees(prev => prev.filter(a => a.enrolleeId !== enrolleeId));
    } catch (error) {
      console.error('Failed to remove participant:', error);
    } finally {
      setUpdatingParticipantId(null);
    }
  };

  // Immediate operation: Change attendance status
  const handleAttendanceChange = async (enrolleeId, newStatus) => {
    if (!event?.id) return;
    setUpdatingParticipantId(enrolleeId);
    try {
      await dispatch(eventCommands.updateAttendanceStatus({
        eventId: parseInt(event.id),
        participantId: enrolleeId,
        attendanceStatus: newStatus,
        projectId: project?.id
      })).unwrap();
      // Optimistic update - update status in local attendees
      setOptimisticAttendees(prev => prev.map(a =>
        a.enrolleeId === enrolleeId ? { ...a, attendance_status: newStatus } : a
      ));
    } catch (error) {
      console.error('Failed to update attendance:', error);
    } finally {
      setUpdatingParticipantId(null);
    }
  };

  const handleClose = () => {
    resetDateTimes('', '');
    // The whole empty form: the next opening draws once with it before the event loads
    setFormData(emptyEventForm(theme.palette.primary.main));
    setOptimisticAttendees([]);
    setUpdatingParticipantId(null);
    onClose();
  };

  const handleSubmit = async () => {
    if (!formData.title.trim()) {
      return;
    }

    setLoading(true);
    try {
      const { selectedGroups, ...fields } = formData;
      // CQRS: Use semantic command for updating event
      await dispatch(eventCommands.updateEvent({
        eventId: parseInt(event.id),
        updates: {
          ...fields,
          ...changedGroups(event, selectedGroups),
          start: clock.momentOf(...startDateTime.split('T')).toISOString(),
          end: clock.momentOf(...endDateTime.split('T')).toISOString(),
          textColor: '#fff' // Default text color for contrast
        },
        projectId: project?.id
      })).unwrap();

      handleClose();
    } catch (error) {
      console.error('Error updating event:', error);
      // Error notification is handled by the semantic command
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteClick = () => {
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!event?.id) return;

    setDeleting(true);
    try {
      // CQRS: Use semantic command for deleting event
      await dispatch(eventCommands.deleteEvent({
        eventId: parseInt(event.id),
        projectId: project?.id
      })).unwrap();

      setDeleteDialogOpen(false);
      handleClose();
    } catch (error) {
      console.error('Error deleting event:', error);
      // Error notification is handled by the semantic command
    } finally {
      setDeleting(false);
    }
  };

  const formatDateTime = (dateTimeString) => {
    if (!dateTimeString) return '';
    return clock.print(dateTimeString, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  };

  const selectedEventType = eventTypeOptions.find(option => option.value === formData.eventType);

  // Early return if no event provided
  if (!event) {
    return null;
  }

  // Don't render anything if dialog was never opened (saves resources)
  if (!wasOpened) {
    return null;
  }

  return (
    <Dialog
      key={`edit-event-${event?.id}`}
      open={open}
      onClose={handleClose}
      maxWidth="sm"
      fullWidth
      disablePortal={false}
      slotProps={{
        paper: {
        sx: {
          borderRadius: 2,
          maxHeight: '90vh',
          height: 'auto',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }
        }
      }}
    >
      <MainCard
        title={
          <Stack direction="row" spacing={2} sx={{
            alignItems: "center"
          }}>
            <Avatar
              sx={{
                bgcolor: alpha(formData.color, 0.1),
                color: formData.color,
                width: 40,
                height: 40
              }}
            >
              {selectedEventType?.icon}
            </Avatar>
            <Box sx={{ flex: 1 }}>
              <Typography variant="h6" sx={{
                fontWeight: 600
              }}>
                Edit Event
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {event && formatDateTime(event.start)}
              </Typography>
            </Box>
            <Box>
              <Typography
                variant="body2"
                sx={{
                  color: "text.secondary",
                  mb: 1,
                  fontSize: '0.75rem'
                }}>
                Event Color
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {colorOptions.slice(0, 8).map((color) => (
                  <Box
                    key={color.name}
                    onClick={() => handleColorChange(color.value)}
                    sx={{
                      width: 24,
                      height: 24,
                      borderRadius: 0.5,
                      bgcolor: color.value,
                      cursor: 'pointer',
                      border: formData.color === color.value ? `2px solid ${theme.palette.text.primary}` : '1px solid transparent',
                      transition: 'all 0.2s ease',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      '&:hover': {
                        transform: 'scale(1.05)'
                      }
                    }}
                  >
                    {formData.color === color.value && (
                      <Typography 
                        sx={{ 
                          color: color.textColor || 'white', 
                          fontSize: 10, 
                          fontWeight: 'bold',
                          textShadow: color.textColor === '#000000' ? '1px 1px 2px rgba(255,255,255,0.5)' : '1px 1px 2px rgba(0,0,0,0.5)'
                        }}
                      >
                        ✓
                      </Typography>
                    )}
                  </Box>
                ))}
              </Box>
            </Box>
          </Stack>
        }
        secondary={
          <IconButton onClick={handleClose} size="small">
            <Close />
          </IconButton>
        }
        modal
        sx={{
          m: 0,
          '& .MuiCardContent-root': {
            p: 0,
          }
        }}
      >
        <Box sx={{ p: 3, flex: 1, overflow: 'auto' }}>
          <Grid container spacing={2}>
            {/* Basic Information */}
            <Grid size={12}>
              <Typography variant="subtitle1" gutterBottom sx={{
                fontWeight: 600
              }}>
                Basic Information
              </Typography>
            </Grid>

            {/* Event Title */}
            <Grid
              size={{
                xs: 12,
                sm: 8
              }}>
              <TextField
                fullWidth
                label="Event Title"
                value={formData.title}
                onChange={(e) => handleInputChange('title', e.target.value)}
                required
                size="small"
              />
            </Grid>

            {/* Event Type */}
            <Grid
              size={{
                xs: 12,
                sm: 4
              }}>
              <FormControl fullWidth size="small">
                <InputLabel>Event Type</InputLabel>
                <Select
                  value={formData.eventType}
                  label="Event Type"
                  onChange={(e) => handleEventTypeChange(e.target.value)}
                >
                  {eventTypeOptions.map((option) => (
                    <MenuItem key={option.value} value={option.value}>
                      {option.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>

            {/* Course Selection - Only show when event type is 'course' */}
            {formData.eventType === 'course' && (
              <Grid size={12}>
                <Autocomplete
                  fullWidth
                  size="small"
                  options={availableCourses}
                  getOptionLabel={(option) => option.displayName || option.title || ''}
                  value={availableCourses.find(c => c.id === formData.courseId) || null}
                  onChange={(_, newValue) => handleInputChange('courseId', newValue?.id || null)}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label="Select Course"
                      placeholder="Choose a course"
                    />
                  )}
                />
              </Grid>
            )}

            {/* Description */}
            <Grid size={12}>
              <TextField
                fullWidth
                label="Description"
                multiline
                rows={2}
                size="small"
                value={formData.description}
                onChange={(e) => handleInputChange('description', e.target.value)}
              />
            </Grid>

            {/* Timing Section */}
            <Grid size={12}>
              <Divider sx={{ my: 1 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  alignItems: "center"
                }}>
                <Typography variant="subtitle1" sx={{
                  fontWeight: 600
                }}>
                  Timing & Location
                </Typography>
                <FormControlLabel
                  control={
                    <Switch
                      checked={formData.allDay}
                      onChange={(e) => handleInputChange('allDay', e.target.checked)}
                      size="small"
                    />
                  }
                  label={<Typography variant="body2">All Day</Typography>}
                  sx={{ mr: 0 }}
                />
              </Stack>
            </Grid>

            {/* Start Time */}
            <Grid size={6}>
              <TextField
                fullWidth
                label="Start"
                type="datetime-local"
                size="small"
                value={startDateTime}
                onChange={(e) => setStartDateTime(e.target.value)}
                disabled={formData.allDay}
                helperText={`${projectZone(project?.project_settings?.timezone).isMissing ? 'Your own time' : 'Project time'} (${placeName(clock.timeZone)})`}
                slotProps={{
                  inputLabel: { shrink: true }
                }}
              />
            </Grid>

            {/* End Time */}
            <Grid size={6}>
              <TextField
                fullWidth
                label="End"
                type="datetime-local"
                size="small"
                value={endDateTime}
                onChange={(e) => setEndDateTime(e.target.value)}
                disabled={formData.allDay}
                error={endTimeError}
                helperText={endTimeHelperText}
                slotProps={{
                  inputLabel: { shrink: true }
                }}
              />
            </Grid>

            {/* Delivery Mode Toggle */}
            <Grid size={12}>
              <ToggleButtonGroup
                value={formData.deliveryMode}
                exclusive
                onChange={(_, newMode) => {
                  if (newMode !== null) {
                    handleInputChange('deliveryMode', newMode);
                  }
                }}
                size="small"
                fullWidth
              >
                <ToggleButton value="in_person" sx={{ textTransform: 'none', gap: 1 }}>
                  <LocationOn fontSize="small" />
                  In Person
                </ToggleButton>
                <ToggleButton value="remote" sx={{ textTransform: 'none', gap: 1 }}>
                  <Videocam fontSize="small" />
                  Remote
                </ToggleButton>
              </ToggleButtonGroup>
            </Grid>

            {/* In Person: Location & Room */}
            {formData.deliveryMode === 'in_person' && (
              <>
                <Grid
                  size={{
                    xs: 12,
                    sm: 6
                  }}>
                  <TextField
                    fullWidth
                    label="Location"
                    size="small"
                    value={formData.location}
                    onChange={(e) => handleInputChange('location', e.target.value)}
                    placeholder="Optional"
                  />
                </Grid>
                <Grid
                  size={{
                    xs: 12,
                    sm: 6
                  }}>
                  <Autocomplete
                    fullWidth
                    size="small"
                    options={availableRooms}
                    getOptionLabel={(option) => option.name || ''}
                    value={availableRooms.find(room => room.id === formData.roomId) || null}
                    onChange={(_, newValue) => handleInputChange('roomId', newValue?.id || null)}
                    noOptionsText="No rooms available for this project"
                    renderOption={(props, option) => (
                      <li {...props}>
                        <Stack>
                          <Typography variant="body2">{option.name}</Typography>
                          {option.location && (
                            <Typography variant="caption" sx={{
                              color: "text.secondary"
                            }}>
                              {option.location}{option.capacity ? ` • Capacity: ${option.capacity}` : ''}
                            </Typography>
                          )}
                        </Stack>
                      </li>
                    )}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label="Room"
                        placeholder={availableRooms.length > 0 ? "Select room" : "No rooms available"}
                      />
                    )}
                  />
                </Grid>
              </>
            )}

            {/* Remote: Meeting Link */}
            {formData.deliveryMode === 'remote' && (
              <Grid size={12}>
                <TextField
                  fullWidth
                  label="Meeting Link"
                  size="small"
                  value={formData.meetingLink}
                  onChange={(e) => handleInputChange('meetingLink', e.target.value)}
                  placeholder="https://zoom.us/j/..."
                  slotProps={{
                    input: {
                    startAdornment: <LinkIcon sx={{ mr: 1, color: 'text.secondary', fontSize: '1.2rem' }} />
                    }
                  }}
                />
              </Grid>
            )}

            {/* Instructor */}
            <Grid
              size={{
                xs: 12,
                sm: 6
              }}>
              <Autocomplete
                fullWidth
                size="small"
                options={availableInstructors}
                getOptionLabel={(option) => option.name}
                value={availableInstructors.find(inst => inst.id === formData.instructor?.id) || null}
                onChange={(_, newValue) => handleInputChange('instructor', newValue)}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Instructor"
                    placeholder="Select"
                  />
                )}
              />
            </Grid>

            {/* Timezone */}
            <Grid size={12}>
              <TimezoneSelect
                value={formData.timezone || project?.project_settings?.timezone || 'UTC'}
                onChange={(value) => handleInputChange('timezone', value)}
                label="Timezone"
                size="small"
              />
            </Grid>

            {/* Participants & Groups Section */}
            <Grid size={12}>
              <Divider sx={{ my: 1 }} />
              <Typography variant="subtitle1" gutterBottom sx={{
                fontWeight: 600
              }}>
                Participants & Groups
              </Typography>
            </Grid>

            {/* Group Assignment (Batched - saves with form) */}
            <Grid size={12}>
              <Autocomplete
                multiple
                fullWidth
                size="small"
                options={projectGroups}
                getOptionLabel={(option) => option.groupName || ''}
                value={projectGroups.filter(g => formData.selectedGroups.includes(g.id))}
                onChange={(_, newValue) => handleInputChange('selectedGroups', newValue.map(g => g.id))}
                disableCloseOnSelect
                isOptionEqualToValue={(option, value) => option.id === value.id}
                renderValue={(value, getItemProps) =>
                  value.map((group, index) => (
                    <Chip
                      {...getItemProps({ index })}
                      key={group.id}
                      label={group.groupName}
                      size="small"
                      avatar={
                        <Box sx={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          bgcolor: group.chipColor || theme.palette.primary.main,
                          ml: 0.5
                        }} />
                      }
                    />
                  ))
                }
                renderOption={(props, option) => (
                  <li {...props}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box sx={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        bgcolor: option.chipColor || theme.palette.primary.main
                      }} />
                      <Typography variant="body2">{option.groupName}</Typography>
                      <Typography variant="caption" sx={{
                        color: "text.secondary"
                      }}>
                        ({option.participants?.length || 0})
                      </Typography>
                    </Box>
                  </li>
                )}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Assigned Groups"
                    placeholder="Select groups..."
                    helperText="Group changes apply when you save"
                  />
                )}
              />
            </Grid>

            {/* Attendees (Immediate operations) */}
            <Grid size={12}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                <Typography variant="body2" sx={{
                  fontWeight: 600
                }}>
                  Attendees ({attendanceStats.total})
                </Typography>
                <AttendanceStats attendanceStats={attendanceStats} />
              </Box>

              {/* Add Individual Participant */}
              <Autocomplete
                fullWidth
                size="small"
                options={availableParticipantsToAdd}
                getOptionLabel={(option) =>
                  `${option.participant?.firstName || ''} ${option.participant?.lastName || ''}`.trim()
                }
                onChange={(_, newValue) => {
                  if (newValue) handleAddParticipant(newValue);
                }}
                value={null}
                blurOnSelect
                renderOption={(props, option) => (
                  <li {...props}>
                    <Box>
                      <Typography variant="body2">
                        {option.participant?.firstName} {option.participant?.lastName}
                      </Typography>
                      <Typography variant="caption" sx={{
                        color: "text.secondary"
                      }}>
                        {option.participant?.role?.title || 'No Role'}
                        {option.participant?.email ? ` - ${option.participant.email}` : ''}
                      </Typography>
                    </Box>
                  </li>
                )}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    placeholder="Add individual participant..."
                    size="small"
                  />
                )}
                sx={{ mb: 1 }}
              />

              {/* Attendees List */}
              <Box sx={{
                maxHeight: 200,
                overflowY: 'auto',
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: 1
              }}>
                {currentAttendees.length === 0 ? (
                  <Typography
                    variant="body2"
                    sx={{
                      color: "text.secondary",
                      p: 2,
                      textAlign: 'center'
                    }}>
                    No attendees yet
                  </Typography>
                ) : (
                  currentAttendees.map((attendee, index) => {
                    const participant = attendee.enrollee?.participant;
                    if (!participant) return null;
                    return (
                      <Box
                        key={attendee.enrolleeId}
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          py: 0.5,
                          px: 1,
                          borderBottom: index < currentAttendees.length - 1 ? '1px solid' : 'none',
                          borderColor: 'divider',
                          '&:hover': { backgroundColor: 'action.hover' }
                        }}
                      >
                        <Typography
                          variant="body2"
                          sx={{
                            fontSize: '0.8rem',
                            flex: 1,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            mr: 1
                          }}
                        >
                          {participant.firstName} {participant.lastName}
                        </Typography>
                        <Stack direction="row" spacing={0.5} sx={{
                          alignItems: "center"
                        }}>
                          {ATTENDANCE_STATUS_CHOICES
                            .filter(s => s.value !== 'not_needed')
                            .map(status => (
                              <Chip
                                key={status.value}
                                label={status.text}
                                size="small"
                                variant={attendee.attendance_status === status.value ? 'filled' : 'outlined'}
                                color={
                                  status.value === 'present' ? 'success' :
                                  status.value === 'absent' ? 'error' :
                                  status.value === 'late' ? 'warning' : 'info'
                                }
                                onClick={() => handleAttendanceChange(attendee.enrolleeId, status.value)}
                                disabled={updatingParticipantId === attendee.enrolleeId}
                                sx={{ height: 20, fontSize: '0.65rem', cursor: 'pointer' }}
                              />
                            ))}
                          <IconButton
                            size="small"
                            onClick={() => handleRemoveParticipant(attendee.enrolleeId)}
                            disabled={updatingParticipantId === attendee.enrolleeId}
                            sx={{ color: 'error.main', p: 0.25 }}
                          >
                            <Close sx={{ fontSize: 14 }} />
                          </IconButton>
                        </Stack>
                      </Box>
                    );
                  })
                )}
              </Box>
            </Grid>

          </Grid>

        </Box>
        
        {/* Actions - Fixed at bottom, always visible */}
        <Stack
          direction="row"
          spacing={2}
          sx={{
            justifyContent: "space-between",
            alignItems: "center",
            p: 2,
            px: 3,
            borderTop: `1px solid ${theme.palette.divider}`,
            backgroundColor: 'background.paper',
            flexShrink: 0
          }}
        >
          <Button
            variant="outlined"
            color="error"
            onClick={handleDeleteClick}
            disabled={loading || deleting}
            startIcon={<Delete />}
          >
            Delete
          </Button>
          <Stack direction="row" spacing={2}>
            <Button
              variant="outlined"
              onClick={handleClose}
              disabled={loading || deleting}
              sx={{ minWidth: 100 }}
            >
              Cancel
            </Button>
            <Button
              variant="contained"
              onClick={handleSubmit}
              disabled={loading || deleting || !formData.title.trim() || !canSaveDateTime}
              startIcon={<Save />}
              sx={{ minWidth: 140 }}
            >
              {loading ? 'Saving...' : 'Save Changes'}
            </Button>
          </Stack>
        </Stack>
      </MainCard>

      {/* Delete Confirmation Dialog */}
      <DeleteCard
        open={deleteDialogOpen}
        onClose={() => setDeleteDialogOpen(false)}
        onDelete={handleDeleteConfirm}
        title="Delete Event"
        itemName={event?.title}
        message={`Are you sure you want to delete "${event?.title}"? This action cannot be undone.`}
        loading={deleting}
      />
    </Dialog>
  );
};

export default EditEventDialog;