import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  Box,
  Typography,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Chip,
  Stack,
  Card,
  CardContent,
  IconButton,
  Button,
  Divider,
  Avatar,
  useTheme,
  alpha,
  Collapse,
  Tooltip,
  Badge,
  TextField,
  MenuItem,
  InputAdornment,
  Autocomplete,
  Switch,
  FormControlLabel,
  useMediaQuery
} from '@mui/material';
import MainCard from 'components/MainCard';
import {
  ExpandMore,
  AccessTime,
  LocationOn,
  Person,
  Group,
  CalendarToday,
  AddCircleOutlineOutlined as AddCircleOutline,
  CheckCircle,
  Cancel,
  Schedule,
  FiberManualRecord,
  NavigateNext,
  MoreVert,
  Save,
  Edit,
  KeyboardArrowDown,
  ViewList,
  ViewModule,
  Search,
  Close
} from '@mui/icons-material';
import { DndProvider, useDrag, useDrop } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import DraggableEventCard from '../../features/events/components/DraggableEventCard';
import AddEventDialog from '../../features/events/dialogs/AddEventDialog';
import EditEventDialog from '../../features/events/dialogs/EditEventDialog';
import { groupEventsByDay } from '../../utils/eventsByDay';
import { hourSlots } from '../../utils/hourSlots';
import { dayKeyOf, readDay } from 'utils/days';
import useAgendaClock from 'hooks/useAgendaClock';
import { useDispatch } from 'store';
import { openSnackbar } from 'store/reducers/snackbar';
import { answerOf, refusalText } from 'utils/refusalText';
import { updateEvent } from 'store/commands/eventCommands';

// Drag types
const ItemTypes = {
  EVENT: 'event'
};



/** "09:00" for 9 */
const fullHour = (hour) => `${String(hour).padStart(2, '0')}:00`;

// ==============================|| DROP ZONE TIME SLOT ||============================== //

const DropZoneTimeSlot = ({ time, events, hour, dayDate, isLast, onDrop, onSelect, onTimeEdit, selectedTimeSlot, theme, localEvents, project, setSelectedEventTime, setSelectedEventDate, setAddEventDialogOpen, onEventUpdate, onEditEvent, conflictingEvents, isMobile }) => {
  const [isHovering, setIsHovering] = useState(false);
  
  const [{ isOver, canDrop }, drop] = useDrop({
    accept: ItemTypes.EVENT,
    drop: (item) => {
      onDrop(item.event, dayDate, hour);
    },
    collect: (monitor) => ({
      isOver: monitor.isOver(),
      canDrop: monitor.canDrop(),
    }),
  });

  const hasEvent = events.length > 0;
  const isDropActive = isOver && canDrop;

  const handleAddEvent = () => {
    setSelectedEventTime(fullHour(hour));
    setSelectedEventDate(dayDate);
    setAddEventDialogOpen(true);
  };

  return (
    <Box
      ref={drop}
      sx={{ position: 'relative', display: 'flex', gap: isMobile ? 1 : 2 }}
    >
      {/* Timeline - Hide on mobile */}
      {!isMobile && (
        <Box sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          width: 80,
          flexShrink: 0
        }}>
          <Typography
            variant="body2"
            sx={{
              fontWeight: 500,
              color: hasEvent ? 'text.primary' : 'text.secondary',
              mb: 1
            }}
          >
            {time}
          </Typography>
          <Box sx={{
            width: 12,
            height: 12,
            borderRadius: '50%',
            bgcolor: hasEvent ? (events[0].eventType === 'course' ? theme.palette.primary.main : theme.palette.info.main) : theme.palette.grey[700],
            border: `2px solid ${theme.palette.background.paper}`,
            boxShadow: hasEvent ? theme.shadows[2] : 'none',
            zIndex: 1
          }} />
          {!isLast && (
            <Box sx={{
              width: 2,
              flex: 1,
              bgcolor: theme.palette.divider,
              mt: 1
            }} />
          )}
        </Box>
      )}

      {/* Event Card or Drop Zone */}
      {hasEvent ? (
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {events.map((event) => (
            <DraggableEventCard
              key={event.id}
              event={event}
              isSelected={selectedTimeSlot === event.id}
              isConflicting={conflictingEvents && conflictingEvents.includes(event.id)}
              onSelect={onSelect}
              onTimeEdit={onTimeEdit}
              onMoveToNextDay={onTimeEdit}
              allEvents={localEvents}
              project={project}
              onEventUpdate={onEventUpdate}
              onEditEvent={onEditEvent}
            />
          ))}
        </Box>
      ) : (
        <Box
          onMouseEnter={() => setIsHovering(true)}
          onMouseLeave={() => setIsHovering(false)}
          sx={{
            flex: 1,
            mb: 3,
            minHeight: 80,
            border: isDropActive
              ? `2px solid ${theme.palette.primary.main}`
              : `1px dashed ${theme.palette.divider}`,
            borderRadius: 1,
            bgcolor: isDropActive
              ? alpha(theme.palette.primary.main, 0.1)
              : isHovering
                ? alpha(theme.palette.primary.main, 0.05)
                : 'transparent',
            transition: 'all 0.2s ease',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: canDrop ? 1 : 0.3,
            position: 'relative',
            cursor: isHovering ? 'pointer' : 'default'
          }}
        >
          {isDropActive && (
            <Typography variant="body2" color="primary" sx={{ fontWeight: 600 }}>
              📅 Drop event here
            </Typography>
          )}
          {canDrop && !isDropActive && !isHovering && (
            <Typography variant="caption" sx={{
              color: "text.secondary"
            }}>
              Drop zone
            </Typography>
          )}
          {isHovering && !isDropActive && (
            <Button
              variant="contained"
              size="small"
              startIcon={<AddCircleOutline />}
              onClick={handleAddEvent}
              sx={{
                bgcolor: theme.palette.mode === 'dark' 
                  ? theme.palette.primary.main 
                  : theme.palette.primary.main,
                color: theme.palette.mode === 'dark'
                  ? theme.palette.primary.contrastText
                  : '#FFFFFF',
                fontSize: '0.75rem',
                px: 2,
                py: 0.5,
                minWidth: 'auto',
                boxShadow: theme.shadows[2],
                '&:hover': {
                  bgcolor: theme.palette.mode === 'dark'
                    ? theme.palette.primary.dark
                    : theme.palette.primary.dark,
                  color: '#FFFFFF',
                  boxShadow: theme.shadows[4],
                  transform: 'translateY(-1px)'
                }
              }}
            >
              Add Event
            </Button>
          )}
        </Box>
      )}
    </Box>
  );
};

// ==============================|| DAY FOCUS FIELD ||============================== //

const DayFocusField = ({ value, isRead, onRetry, onSave }) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const saving = useRef(false);

  const handleSave = async () => {
    const text = draft.trim();
    if (saving.current) return;
    if (text || value) { // emptied, the focus is taken away
      saving.current = true;
      const saved = await onSave(text);
      saving.current = false;
      // Not saved: what was typed stays in the field, and can be saved again
      if (!saved) return;
    }
    setIsEditing(false);
    setDraft('');
  };

  if (isEditing) {
    return (
      <TextField
        size="small"
        autoFocus
        placeholder="Enter focus of the day..."
        value={draft}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            handleSave();
          } else if (e.key === 'Escape') {
            setIsEditing(false);
            setDraft('');
          }
        }}
        onBlur={handleSave}
        sx={{
          mt: 0.5,
          '& .MuiInputBase-root': { height: 28, fontSize: '0.8rem' },
          '& .MuiOutlinedInput-input': { py: 0.5, px: 1 },
          minWidth: 220
        }}
      />
    );
  }

  const words = (text, color, onClick) => (
    <Typography
      variant="caption"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      sx={{
        mt: 0.5,
        display: 'block',
        color,
        fontStyle: value ? 'normal' : 'italic',
        cursor: 'pointer',
        '&:hover': {
          color: 'primary.main',
          textDecoration: 'underline'
        }
      }}
    >
      {text}
    </Typography>
  );

  if (onRetry) return words('The focus of the day couldn\'t be loaded. Try again', 'error.main', onRetry);
  if (!isRead) return null;
  return words(value ? `Focus: ${value}` : '+ Add focus of the day', value ? 'text.secondary' : 'text.disabled', () => {
    setDraft(value || '');
    setIsEditing(true);
  });
};

// ==============================|| AGENDA VIEW ||============================== //

const AgendaViewContent = ({ project, events, curriculums = [], onEventSelect }) => {
  const theme = useTheme();
  const dispatch = useDispatch();
  const clock = useAgendaClock();
  const matchDownSM = useMediaQuery(theme.breakpoints.down('sm'));
  const [expandedDays, setExpandedDays] = useState([]);
  const [isTodayAsked, setIsTodayAsked] = useState(false); // "Today" was pressed, and today is none of the days
  const [selectedTimeSlot, setSelectedTimeSlot] = useState(null);
  const [localEvents, setLocalEvents] = useState(events);
  const [viewMode, setViewMode] = useState('compact'); // 'detailed' or 'compact'
  const [hasInitialized, setHasInitialized] = useState(false);
  const [useProjectTimeRange, setUseProjectTimeRange] = useState(true);
  const [addEventDialogOpen, setAddEventDialogOpen] = useState(false);
  const [selectedEventTime, setSelectedEventTime] = useState('');
  const [selectedEventDate, setSelectedEventDate] = useState(null);
  const [conflictingEvents, setConflictingEvents] = useState([]);
  const [isCreatingEvent, setIsCreatingEvent] = useState(false);
  // Edit dialog state - lifted from DraggableEventCard to prevent re-render issues
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [eventToEdit, setEventToEdit] = useState(null);

  // Focus of the day - single bulk fetch for all days
  const [dayFocusMap, setDayFocusMap] = useState(null); // null until it was read: no day is known to be without one
  const [focusFailed, setFocusFailed] = useState(false);
  const focusAsked = useRef(0);

  const fetchAllFocus = useCallback(async () => {
    if (!project?.id) return;
    focusAsked.current += 1;
    const question = focusAsked.current;
    const isLast = () => question === focusAsked.current;
    setDayFocusMap(null);
    setFocusFailed(false);
    try {
      const data = await answerOf(await fetch(`/api/projects/daily-focus?projectId=${project.id}`));
      const map = {};
      if (Array.isArray(data)) {
        data.forEach(entry => {
          const dateKey = dayKeyOf(readDay(entry.date));
          map[dateKey] = entry.focus;
        });
      }
      if (isLast()) setDayFocusMap(map);
    } catch (error) {
      console.error('Error fetching the focus of the days:', error);
      if (isLast()) setFocusFailed(true);
    }
  }, [project?.id]);

  useEffect(() => {
    fetchAllFocus();
    return () => { focusAsked.current += 1; };
  }, [fetchAllFocus]);

  const handleSaveFocus = useCallback(async (dateStr, text) => {
    if (!project?.id) return false;
    try {
      const response = await fetch(`/api/projects/daily-focus?projectId=${project.id}&date=${dateStr}`, text ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ focus: text })
      } : { method: 'DELETE' });
      const isGoneAlready = !text && response.status === 404; // somebody else took it away
      if (!isGoneAlready) await answerOf(response);
      setDayFocusMap(prev => ({ ...prev, [dateStr]: text }));
      return true;
    } catch (error) {
      console.error('Error saving the focus of the day:', error);
      dispatch(openSnackbar({
        open: true,
        message: refusalText(error, text ? 'The focus of the day could not be saved' : 'The focus of the day could not be taken away'),
        variant: 'alert',
        alert: { color: 'error' },
        close: false
      }));
      return false;
    }
  }, [project?.id, dispatch]);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState([]);

  // Callback to open edit dialog from child components
  const handleOpenEditDialog = useCallback((event) => {
    setEventToEdit(event);
    setEditDialogOpen(true);
  }, []);

  // Search functionality - filter events based on query
  useEffect(() => {
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      const filtered = localEvents.filter(event => {
        const title = (event.title || '').toLowerCase();
        const description = (event.description || '').toLowerCase();
        const courseName = (event.course?.name || event.courseName || '').toLowerCase();
        const moduleName = (event.module?.name || event.moduleName || '').toLowerCase();
        return title.includes(query) || description.includes(query) ||
               courseName.includes(query) || moduleName.includes(query);
      });
      setSearchResults(filtered.slice(0, 8)); // Limit to 8 results
    } else {
      setSearchResults([]);
    }
  }, [searchQuery, localEvents]);

  // Function to detect overlapping/conflicting events
  const detectConflicts = useCallback((events) => {
    const conflicts = [];
    
    for (let i = 0; i < events.length; i++) {
      for (let j = i + 1; j < events.length; j++) {
        const event1 = events[i];
        const event2 = events[j];
        
        const start1 = new Date(event1.start);
        const end1 = new Date(event1.end);
        const start2 = new Date(event2.start);
        const end2 = new Date(event2.end);
        
        // Check if events overlap
        const hasTimeOverlap = 
          (start1 < end2 && end1 > start2) || 
          (start2 < end1 && end2 > start1);
        
        // Check if they're on the same day for all-day events
        const sameDay = clock.isSameDay(start1, start2);
        
        if (hasTimeOverlap || (event1.allDay && event2.allDay && sameDay)) {
          // Add both events to conflicts if not already there
          if (!conflicts.find(c => c.id === event1.id)) {
            conflicts.push(event1);
          }
          if (!conflicts.find(c => c.id === event2.id)) {
            conflicts.push(event2);
          }
        }
      }
    }
    
    return conflicts;
  }, [clock]);

  // Update conflicts when events change
  useEffect(() => {
    const conflicts = detectConflicts(localEvents);
    setConflictingEvents(conflicts.map(e => e.id));
  }, [localEvents, detectConflicts]);

  // Groups data is provided via props from parent component that manages project data
  // No need to fetch groups separately as they're part of the project agenda data

  // Update local events when props change
  React.useEffect(() => {
    setLocalEvents(events);
  }, [events]);

  // Callback to update a specific event in localEvents (for immediate UI updates)
  const updateLocalEvent = useCallback((eventId, updatedData) => {
    setLocalEvents(prevEvents => 
      prevEvents.map(event => 
        event.id === eventId 
          ? { ...event, ...updatedData }
          : event
      )
    );
  }, []);

  // Group events by day
  const eventsByDay = useMemo(
    () => groupEventsByDay(project, localEvents, clock),
    [localEvents, clock, project?.startDate, project?.endDate, project?.duration, project?.project_settings]
  );

  // Navigate to a specific event from search
  const handleNavigateToEvent = useCallback((event) => {
    // Find which day this event belongs to
    const eventDay = clock.dayOf(event.start);

    // Find the day number for this event
    const dayIndex = eventsByDay.findIndex(day => day.key === eventDay);

    if (dayIndex !== -1) {
      const dayNumber = eventsByDay[dayIndex].dayNumber;

      // Expand that day if not already expanded
      setExpandedDays(prev => {
        if (prev.includes(dayNumber)) return prev;
        return [...prev, dayNumber];
      });

      // Select the event
      setSelectedTimeSlot(event.id);
      if (onEventSelect) {
        onEventSelect(event.id);
      }

      // Scroll to the day section after a brief delay
      setTimeout(() => {
        const dayElement = document.getElementById(`day-section-${dayNumber}`);
        if (dayElement) {
          dayElement.scrollIntoView({
            behavior: 'smooth',
            block: 'start'
          });
        }
      }, 100);
    }

    // Close search
    setSearchQuery('');
    setSearchOpen(false);
  }, [eventsByDay, onEventSelect, clock]);

  // Set only today's events as expanded by default on first load and scroll to today
  // Until the project and its events are here, the days are placeholders that start today: wait for the real ones
  const hasRealDays = Boolean(project?.id) && localEvents.length > 0;
  React.useEffect(() => {
    if (hasRealDays && eventsByDay.length > 0 && !hasInitialized) {
      // Find today's day and expand only that
      const todayDay = eventsByDay.find(d => d.isToday);
      if (todayDay) {
        setExpandedDays([todayDay.dayNumber]);

        // Scroll to today's section after a brief delay to ensure DOM is ready
        setTimeout(() => {
          const todayElement = document.getElementById(`day-section-${todayDay.dayNumber}`);
          if (todayElement) {
            todayElement.scrollIntoView({
              behavior: 'smooth',
              block: 'start',
              inline: 'nearest'
            });
          }
        }, 100);
      } else {
        // If no events today, expand the first day with events
        setExpandedDays([eventsByDay[0].dayNumber]);
      }
      setHasInitialized(true);
    }
  }, [eventsByDay, hasInitialized, hasRealDays]);

  // Listen for custom event to expand a specific day (from Today button)
  React.useEffect(() => {
    const handleExpandDay = (e) => {
      const { dayNumber, eventId } = e.detail;
      if (dayNumber) {
        // Expand the day if not already expanded
        setExpandedDays(prev => {
          if (prev.includes(dayNumber)) return prev;
          return [...prev, dayNumber];
        });

        // If an event ID is provided, select it
        if (eventId) {
          setSelectedTimeSlot(eventId);
          if (onEventSelect) {
            onEventSelect(eventId);
          }
        }
      }
    };

    const handleNoToday = () => setIsTodayAsked(true);

    window.addEventListener('agenda:expandDay', handleExpandDay);
    window.addEventListener('agenda:noToday', handleNoToday);
    return () => {
      window.removeEventListener('agenda:expandDay', handleExpandDay);
      window.removeEventListener('agenda:noToday', handleNoToday);
    };
  }, [onEventSelect]);

  // Date range calculation removed - not used in UI

  const handleDayToggle = (dayNumber) => {
    setExpandedDays(prev =>
      prev.includes(dayNumber)
        ? prev.filter(d => d !== dayNumber)
        : [...prev, dayNumber]
    );
  };

  const handleEventDrop = useCallback(async (draggedEvent, dayDate, hour) => {
    // Calculate new start and end times
    const newStart = clock.momentOf(clock.dayOf(dayDate), fullHour(hour));

    const duration = new Date(draggedEvent.end) - new Date(draggedEvent.start);
    const newEnd = new Date(newStart.getTime() + duration);

    const updatedEvent = {
      ...draggedEvent,
      start: newStart.toISOString(),
      end: newEnd.toISOString()
    };

    // Optimistically update the UI first
    const updatedEvents = localEvents.map(event => {
      if (event.id === draggedEvent.id) {
        return updatedEvent;
      }
      return event;
    });

    setLocalEvents(updatedEvents);

    try {
      // Use semantic command for updating event via CQRS architecture
      await dispatch(updateEvent({
        eventId: parseInt(draggedEvent.id),
        updates: {
          start: updatedEvent.start,
          end: updatedEvent.end,
          title: updatedEvent.title
        },
        projectId: project?.id
      })).unwrap();

      // Success notification is handled by the semantic command
    } catch (error) {
      console.error('Error updating event:', error);
      
      // Revert the optimistic update on error
      setLocalEvents(localEvents);
      
      // Error notification is handled by the semantic command
    }
  }, [localEvents, project?.id, dispatch, clock]);


  const handleTimeEdit = useCallback(async (updatedEvent) => {
    try {
      // Use semantic command for updating event time. The card moves when it's saved: until then its fields stay open
      await dispatch(updateEvent({
        eventId: parseInt(updatedEvent.id),
        updates: {
          start: updatedEvent.start,
          end: updatedEvent.end,
          title: updatedEvent.title
        },
        projectId: project?.id
      })).unwrap();
      setLocalEvents(prevEvents => prevEvents.map(event => event.id === updatedEvent.id ? updatedEvent : event));
      return true;
    } catch (error) {
      console.error('Error updating event time:', error);
      // Error notification is handled by the semantic command
      return false;
    }
  }, [project?.id, dispatch]);

  const noEventsToday = (
    <Typography id="agenda-no-today" role="status" variant="body2" sx={{ color: 'text.secondary', textAlign: 'center', p: 2 }}>
      No events today
    </Typography>
  );

  // Draws one day. Called, and not used as a component: a component made in here would be a new one each time this
  // view draws itself, and what somebody was typing in the day would be gone
  const drawDay = (day, { isCompact = false } = {}) => {
    const isExpanded = expandedDays.includes(day.dayNumber);
    const dayEvents = day.events.sort((a, b) => new Date(a.start) - new Date(b.start));
    
    // Count conflicts for this day
    const dayConflicts = dayEvents.filter(event => conflictingEvents.includes(event.id)).length;

    // Generate time slots based on project settings or fallback
    const timeSlots = (() => {
      if (dayEvents.length === 0) return [];

      let startHour = 6; // Fallback default
      let endHour = 22; // Fallback default
      
      if (useProjectTimeRange) {
        // Use project settings if available
        const projectSettings = project?.project_settings;
        if (projectSettings?.startOfDayTime) {
          startHour = parseInt(projectSettings.startOfDayTime.split(':')[0]);
        }
        if (projectSettings?.endOfDayTime) {
          endHour = parseInt(projectSettings.endOfDayTime.split(':')[0]);
        }
      }

      return hourSlots(dayEvents, { firstHour: startHour, lastHour: endHour }, clock);
    })();

    return (
      <Box
        key={day.dayNumber}
        id={`day-section-${day.dayNumber}`}
        sx={{
          mb: 2,
          bgcolor: theme.palette.background.paper,
          borderRadius: 2,
          overflow: 'hidden',
          border: `1px solid ${theme.palette.divider}`
        }}
      >
        {/* Day Header */}
        <Box
          onClick={() => handleDayToggle(day.dayNumber)}
          sx={{
            p: 2,
            cursor: 'pointer',
            backgroundColor: day.isToday ? alpha(theme.palette.primary.main, 0.1) : 'transparent',
            '&:hover': {
              backgroundColor: alpha(theme.palette.primary.main, 0.05)
            },
            transition: 'background-color 0.2s ease'
          }}
        >
          <Stack
            direction="row"
            sx={{
              alignItems: "center",
              justifyContent: "space-between"
            }}>
            <Stack direction="row" spacing={2} sx={{
              alignItems: "center"
            }}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 40,
                  height: 40,
                  borderRadius: '50%',
                  backgroundColor: day.isToday
                    ? theme.palette.primary.main
                    : day.isPast
                      ? theme.palette.grey[700]
                      : theme.palette.grey[800],
                  color: day.isToday
                    ? theme.palette.primary.contrastText
                    : theme.palette.primary.main
                }}
              >
                <Typography variant="subtitle1" sx={{
                  fontWeight: 600
                }}>
                  {day.dayNumber}
                </Typography>
              </Box>

              <Box>
                <Stack direction="row" spacing={1} sx={{
                  alignItems: "center"
                }}>
                  <Typography variant="h6" sx={{
                    fontWeight: 600
                  }}>
                    Day {day.dayNumber}
                  </Typography>
                  {day.isToday && (
                    <Chip label="Today" size="small" color="primary" />
                  )}
                  {day.isPast && (
                    <CheckCircle sx={{ fontSize: 20, color: 'success.main' }} />
                  )}
                </Stack>
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>
                  {clock.print(day.date, {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric'
                  })}
                </Typography>
                {/* Focus of the Day */}
                <DayFocusField
                  isRead={Boolean(dayFocusMap)}
                  onRetry={focusFailed ? fetchAllFocus : undefined}
                  value={dayFocusMap?.[day.key] || ''}
                  onSave={(text) => handleSaveFocus(day.key, text)}
                />
              </Box>
            </Stack>

            <Stack direction="row" spacing={1} sx={{
              alignItems: "center"
            }}>
              <Chip
                label={`${dayEvents.length} events`}
                size="small"
                variant="outlined"
              />
              {dayConflicts > 0 && (
                <Chip
                  label={`${dayConflicts} conflicts`}
                  size="small"
                  color="error"
                  variant="filled"
                  sx={{
                    animation: 'pulse 2s infinite',
                    fontWeight: 600,
                    '@keyframes pulse': {
                      '0%': { transform: 'scale(1)' },
                      '50%': { transform: 'scale(1.05)' },
                      '100%': { transform: 'scale(1)' }
                    }
                  }}
                />
              )}
              <IconButton size="small">
                <ExpandMore
                  sx={{
                    transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.3s ease'
                  }}
                />
              </IconButton>
            </Stack>
          </Stack>
        </Box>

        {/* Day Content */}
        <Collapse in={isExpanded}>
          <Divider />
          {day.isToday && dayEvents.length === 0 && noEventsToday}
          {isCompact ? (
            /* Compact Mode - Timeline with event cards but no gaps */
            <Box sx={{ p: 3, bgcolor: theme.palette.background.default }}>
              {dayEvents.map((event, index) => {
                const timeString = clock.print(event.start, { hour: 'numeric', minute: '2-digit', hour12: true });

                return (
                  <Box key={event.id} sx={{ position: 'relative', display: 'flex', gap: matchDownSM ? 1 : 2, mb: 0.5 }}>
                    {/* Timeline - Hide on mobile */}
                    {!matchDownSM && (
                      <Box sx={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        width: 80,
                        flexShrink: 0
                      }}>
                        <Typography
                          variant="body2"
                          sx={{
                            fontWeight: 500,
                            color: 'text.primary',
                            mb: 1
                          }}
                        >
                          {timeString}
                        </Typography>
                        <Box sx={{
                          width: 12,
                          height: 12,
                          borderRadius: '50%',
                          bgcolor: event.eventType === 'course' ? theme.palette.primary.main : theme.palette.info.main,
                          border: `2px solid ${theme.palette.background.paper}`,
                          boxShadow: theme.shadows[2],
                          zIndex: 1
                        }} />
                        {index < dayEvents.length - 1 && (
                          <Box sx={{
                            width: 2,
                            height: 20,
                            bgcolor: theme.palette.divider,
                            mt: 1
                          }} />
                        )}
                      </Box>
                    )}

                    {/* Event Card */}
                    <DraggableEventCard
                      event={event}
                      isSelected={selectedTimeSlot === event.id}
                      isConflicting={conflictingEvents.includes(event.id)}
                      onSelect={(eventId) => {
                        setSelectedTimeSlot(eventId);
                        if (onEventSelect) {
                          onEventSelect(eventId);
                        }
                      }}
                      onTimeEdit={handleTimeEdit}
                      onMoveToNextDay={handleTimeEdit}
                      allEvents={localEvents}
                      project={project}
                      isCompact={true}
                      onEventUpdate={updateLocalEvent}
                      onEditEvent={handleOpenEditDialog}
                    />
                  </Box>
                );
              })}
              
              {/* Add Event Button for Compact View */}
              <Box sx={{ position: 'relative', display: 'flex', gap: 2, mt: 2 }}>
                <Box sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  width: 80,
                  flexShrink: 0
                }}>
                  <Box sx={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    bgcolor: theme.palette.grey[400],
                    border: `2px solid ${theme.palette.background.paper}`,
                    zIndex: 1
                  }} />
                </Box>
                
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<AddCircleOutline />}
                  disabled={isCreatingEvent || addEventDialogOpen}
                  onClick={() => {
                    setSelectedEventTime('');
                    setSelectedEventDate(day.date);
                    setAddEventDialogOpen(true);
                  }}
                  sx={{
                    borderStyle: 'dashed',
                    borderColor: theme.palette.divider,
                    color: theme.palette.text.secondary,
                    backgroundColor: 'transparent',
                    flex: 1,
                    py: 1,
                    '&:hover': {
                      borderColor: theme.palette.primary.main,
                      color: theme.palette.primary.main,
                      backgroundColor: alpha(theme.palette.primary.main, 0.05)
                    }
                  }}
                >
                  Add Event
                </Button>
              </Box>
            </Box>
          ) : (
            /* Detailed Mode - Timeline with time slots */
            <Box sx={{ p: 3, bgcolor: theme.palette.background.default }}>
              {timeSlots.map((slot, index) => (
                <DropZoneTimeSlot
                  key={slot.hour}
                  time={slot.time}
                  events={slot.events}
                  hour={slot.hour}
                  dayDate={day.date}
                  isLast={index === timeSlots.length - 1}
                  onDrop={handleEventDrop}
                  onSelect={(eventId) => {
                    setSelectedTimeSlot(eventId);
                    if (onEventSelect) {
                      onEventSelect(eventId);
                    }
                  }}
                  onTimeEdit={handleTimeEdit}
                  selectedTimeSlot={selectedTimeSlot}
                  theme={theme}
                  localEvents={localEvents}
                  project={project}
                  setSelectedEventTime={setSelectedEventTime}
                  setSelectedEventDate={setSelectedEventDate}
                  setAddEventDialogOpen={setAddEventDialogOpen}
                  onEventUpdate={updateLocalEvent}
                  onEditEvent={handleOpenEditDialog}
                  conflictingEvents={conflictingEvents}
                  isMobile={matchDownSM}
                />
              ))}

              {/* Add Event Button */}
              <Box sx={{ ml: matchDownSM ? 0 : 12, mt: 2 }}>
                <Button
                  startIcon={<AddCircleOutline />}
                  variant="outlined"
                  size="small"
                  disabled={isCreatingEvent || addEventDialogOpen}
                  onClick={() => {
                    setSelectedEventTime('');
                    setSelectedEventDate(day.date);
                    setAddEventDialogOpen(true);
                  }}
                  sx={{
                    borderStyle: 'dashed',
                    borderColor: theme.palette.divider,
                    color: theme.palette.text.secondary,
                    '&:hover': {
                      borderColor: theme.palette.primary.main,
                      color: theme.palette.primary.main
                    }
                  }}
                >
                  Add Event
                </Button>
              </Box>
            </Box>
          )}
        </Collapse>
      </Box>
    );
  };

  return (
    <Box sx={{ width: '100%' }}>
      {/* Sticky Header - Outside MainCard for proper viewport-relative sticky */}
      <Box
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: 100,
          bgcolor: theme.palette.background.paper,
          borderBottom: `1px solid ${theme.palette.divider}`,
          borderTopLeftRadius: 4,
          borderTopRightRadius: 4,
          px: 2.5,
          py: 2,
          boxShadow: theme.shadows[1]
        }}
      >
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between"
          }}>
          <Typography variant="subtitle1">Agenda</Typography>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            {/* Search */}
            <Box sx={{ position: 'relative' }}>
              {searchOpen ? (
                <TextField
                  size="small"
                  autoFocus
                  placeholder="Search events..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onBlur={() => {
                    // Delay closing to allow click on results
                    setTimeout(() => {
                      if (!searchQuery) {
                        setSearchOpen(false);
                      }
                    }, 200);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchQuery('');
                      setSearchOpen(false);
                    }
                  }}
                  sx={{
                    width: { xs: 160, sm: 220 },
                    '& .MuiOutlinedInput-root': {
                      height: 32
                    }
                  }}
                  slotProps={{
                    input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <Search sx={{ fontSize: 18, color: 'text.secondary' }} />
                      </InputAdornment>
                    ),
                    endAdornment: searchQuery && (
                      <InputAdornment position="end">
                        <IconButton
                          size="small"
                          onClick={() => {
                            setSearchQuery('');
                            setSearchOpen(false);
                          }}
                        >
                          <Close sx={{ fontSize: 16 }} />
                        </IconButton>
                      </InputAdornment>
                    )
                    }
                  }}
                />
              ) : (
                <Tooltip title="Search events">
                  <IconButton
                    size="small"
                    onClick={() => setSearchOpen(true)}
                  >
                    <Search sx={{ fontSize: 20 }} />
                  </IconButton>
                </Tooltip>
              )}

              {/* Search Results Dropdown */}
              {searchOpen && searchResults.length > 0 && (
                <Box
                  sx={{
                    position: 'absolute',
                    top: '100%',
                    right: 0,
                    mt: 0.5,
                    width: { xs: 280, sm: 320 },
                    maxHeight: 400,
                    overflowY: 'auto',
                    bgcolor: 'background.paper',
                    borderRadius: 1,
                    boxShadow: theme.shadows[8],
                    border: `1px solid ${theme.palette.divider}`,
                    zIndex: 1200
                  }}
                >
                  {searchResults.map((event) => {
                    const timeStr = clock.print(event.start, {
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true
                    });
                    const dateStr = clock.print(event.start, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric'
                    });

                    // Find day number for this event
                    const eventDay = clock.dayOf(event.start);
                    const dayInfo = eventsByDay.find(day => day.key === eventDay);
                    const dayNumber = dayInfo?.dayNumber;

                    return (
                      <Box
                        key={event.id}
                        onClick={() => handleNavigateToEvent(event)}
                        sx={{
                          p: 1.5,
                          cursor: 'pointer',
                          borderBottom: `1px solid ${theme.palette.divider}`,
                          '&:hover': {
                            bgcolor: alpha(theme.palette.primary.main, 0.08)
                          },
                          '&:last-child': {
                            borderBottom: 'none'
                          }
                        }}
                      >
                        <Stack
                          direction="row"
                          sx={{
                            alignItems: "center",
                            justifyContent: "space-between"
                          }}>
                          <Typography
                            variant="body2"
                            noWrap
                            sx={{
                              fontWeight: 500,
                              flex: 1
                            }}>
                            {event.title}
                          </Typography>
                          {dayNumber && (
                            <Chip
                              label={`Day ${dayNumber}`}
                              size="small"
                              sx={{
                                height: 20,
                                fontSize: '0.7rem',
                                fontWeight: 600,
                                bgcolor: alpha(theme.palette.primary.main, 0.15),
                                color: theme.palette.primary.main,
                                ml: 1
                              }}
                            />
                          )}
                        </Stack>
                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{
                            alignItems: "center",
                            mt: 0.5
                          }}>
                          <Typography variant="caption" sx={{
                            color: "text.secondary"
                          }}>
                            {dateStr}
                          </Typography>
                          <Typography variant="caption" sx={{
                            color: "text.secondary"
                          }}>
                            •
                          </Typography>
                          <Typography variant="caption" sx={{
                            color: "text.secondary"
                          }}>
                            {timeStr}
                          </Typography>
                          {event.eventType && (
                            <Chip
                              label={event.eventType}
                              size="small"
                              sx={{
                                height: 18,
                                fontSize: '0.65rem',
                                bgcolor: event.eventType === 'course'
                                  ? alpha(theme.palette.primary.main, 0.1)
                                  : alpha(theme.palette.info.main, 0.1),
                                color: event.eventType === 'course'
                                  ? theme.palette.primary.main
                                  : theme.palette.info.main
                              }}
                            />
                          )}
                        </Stack>
                      </Box>
                    );
                  })}
                </Box>
              )}

              {/* No Results Message */}
              {searchOpen && searchQuery && searchResults.length === 0 && (
                <Box
                  sx={{
                    position: 'absolute',
                    top: '100%',
                    right: 0,
                    mt: 0.5,
                    width: { xs: 200, sm: 220 },
                    p: 2,
                    bgcolor: 'background.paper',
                    borderRadius: 1,
                    boxShadow: theme.shadows[8],
                    border: `1px solid ${theme.palette.divider}`,
                    zIndex: 1200
                  }}
                >
                  <Typography variant="body2" align="center" sx={{
                    color: "text.secondary"
                  }}>
                    No events found
                  </Typography>
                </Box>
              )}
            </Box>

            {/* Time Range Toggle - Only show in detailed view, positioned left of view buttons */}
            {!matchDownSM && viewMode === 'detailed' && (
              <>
                <FormControlLabel
                  control={
                    <Switch
                      checked={useProjectTimeRange}
                      onChange={(e) => setUseProjectTimeRange(e.target.checked)}
                      size="small"
                    />
                  }
                  label={
                    <Typography variant="caption" sx={{ fontSize: '0.75rem' }}>
                      {useProjectTimeRange ? 'Project Hours' : 'Extended Hours'}
                    </Typography>
                  }
                  labelPlacement="start"
                  sx={{ mr: 1 }}
                />

                <Divider orientation="vertical" flexItem />
              </>
            )}

            {/* View Toggle */}
            <Stack direction="row" spacing={0.5}>
              <Tooltip title="Detailed Timeline View">
                <IconButton
                  size="small"
                  onClick={() => setViewMode('detailed')}
                  sx={{
                    bgcolor: viewMode === 'detailed' ? alpha(theme.palette.primary.main, 0.1) : 'transparent',
                    color: viewMode === 'detailed' ? theme.palette.primary.main : theme.palette.text.secondary,
                  }}
                >
                  <ViewModule />
                </IconButton>
              </Tooltip>
              <Tooltip title="Compact List View">
                <IconButton
                  size="small"
                  onClick={() => setViewMode('compact')}
                  sx={{
                    bgcolor: viewMode === 'compact' ? alpha(theme.palette.primary.main, 0.1) : 'transparent',
                    color: viewMode === 'compact' ? theme.palette.primary.main : theme.palette.text.secondary,
                  }}
                >
                  <ViewList />
                </IconButton>
              </Tooltip>
            </Stack>

            {/* Controls - Show for both detailed and compact view */}
            <Button
              variant="outlined"
              size="small"
              onClick={() => {
                const allExpanded = expandedDays.length === eventsByDay.length;
                setExpandedDays(allExpanded ? [] : eventsByDay.map(d => d.dayNumber));
              }}
            >
              {expandedDays.length === eventsByDay.length ? 'Collapse All' : 'Expand All'}
            </Button>
          </Stack>
        </Stack>
      </Box>

      <MainCard
        content={true}
        sx={{
          height: 'fit-content',
          borderTopLeftRadius: 0,
          borderTopRightRadius: 0,
          borderTop: 'none',
          ...(matchDownSM && {
            '& .MuiCardContent-root': {
              px: 0
            }
          })
        }}
      >


        {/* Content */}
        {localEvents.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <Schedule sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
            <Typography variant="h6" sx={{
              color: "text.secondary"
            }}>
              No events scheduled
            </Typography>
            <Typography
              variant="body2"
              sx={{
                color: "text.secondary",
                mt: 1,
                mb: 3
              }}>
              Start by adding events to your project schedule
            </Typography>

            <Button
              variant="contained"
              size="medium"
              startIcon={<AddCircleOutline />}
              disabled={isCreatingEvent || addEventDialogOpen}
              onClick={() => {
                setSelectedEventTime('09:00');
                setSelectedEventDate(new Date());
                setAddEventDialogOpen(true);
              }}
              sx={{
                bgcolor: theme.palette.primary.main,
                color: '#FFFFFF',
                textTransform: 'none',
                px: 3,
                py: 1,
                boxShadow: theme.shadows[2],
                '&:hover': {
                  bgcolor: theme.palette.primary.dark,
                  boxShadow: theme.shadows[4]
                }
              }}
            >
              Add Event
            </Button>
          </Box>
        ) : viewMode === 'compact' ? (
          /* Compact View - Same cards, no gaps */
          <Box>
            {isTodayAsked && !eventsByDay.some((day) => day.isToday) && noEventsToday}
            {eventsByDay.map((day) => drawDay(day, { isCompact: true }))}
          </Box>
        ) : (
          /* Detailed View */
          <Box>
            {isTodayAsked && !eventsByDay.some((day) => day.isToday) && noEventsToday}
            {eventsByDay.map((day) => drawDay(day))}
          </Box>
        )}
      </MainCard>

      {/* Add Event Dialog */}
      <AddEventDialog
        open={addEventDialogOpen}
        onClose={() => {
          setAddEventDialogOpen(false);
          setIsCreatingEvent(false);
        }}
        selectedTime={selectedEventTime}
        selectedDate={selectedEventDate}
        project={project}
        onEventCreated={() => {
          // Set creating state to true to disable Add Event buttons
          setIsCreatingEvent(true);
          // The parent component will receive updated events through Redux
          // This will trigger a re-render with the new event
          // Reset creating state after a brief delay to allow RTK Query to update
          setTimeout(() => {
            setIsCreatingEvent(false);
          }, 1000);
        }}
      />

      {/* Edit Event Dialog - Lifted from DraggableEventCard to prevent re-render issues */}
      <EditEventDialog
        open={editDialogOpen}
        onClose={() => {
          setEditDialogOpen(false);
          setEventToEdit(null);
        }}
        event={eventToEdit}
        project={project}
      />
    </Box>
  );
};

// Main component with DnD Provider
const AgendaView = ({ project, events, curriculums, onEventSelect }) => {
  return (
    <DndProvider backend={HTML5Backend}>
      <AgendaViewContent project={project} events={events} curriculums={curriculums} onEventSelect={onEventSelect} />
    </DndProvider>
  );
};

export default AgendaView;