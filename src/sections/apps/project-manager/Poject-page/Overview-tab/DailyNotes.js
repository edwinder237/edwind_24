import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Alert,
  Paper,
  Typography,
  Box,
  Stack,
  Avatar,
  Chip,
  IconButton,
  Button,
  TextField,
  Divider,
  Card,
  CardContent,
  Menu,
  MenuItem,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextareaAutosize,
  Tooltip,
  Grid,
  Collapse,
  CircularProgress,
  Popover,
  FormControl,
  FormControlLabel,
  Radio,
  RadioGroup,
  Select,
  InputLabel
} from '@mui/material';
import {
  Add,
  Edit,
  Delete,
  MoreVert,
  TrendingUp,
  TrendingDown,
  Warning,
  CheckCircle,
  ErrorOutlineOutlined as ErrorOutline,
  School,
  Groups,
  Psychology,
  EmojiEvents,
  CalendarToday,
  Note,
  Close,
  ChevronLeft,
  ChevronRight,
  ContentCopy,
  Description,
  AutoAwesome,
  LocalParking,
  HelpOutlineOutlined as HelpOutline,
  ReportProblem,
  Settings,
  Download
} from '@mui/icons-material';
import { alpha, useTheme } from '@mui/material/styles';
import { useSelector, useDispatch } from 'react-redux';
import { openSnackbar } from 'store/reducers/snackbar';
import { selectAllEvents } from 'store/entities/eventsSlice';
import { selectDailyNotesByProject } from 'store/entities/dailyNotesSlice';
import {
  addKeyHighlight,
  removeKeyHighlight,
  updateKeyHighlight,
  addChallenge,
  removeChallenge,
  updateChallenge,
  fetchDailyNotes,
  summarizeWithAI
} from 'store/commands/dailyNotesCommands';
import { TAB_ASKS_AFTER, useDeleteDailyTrainingNotesMutation, useGetDailyTrainingNotesQuery } from 'store/api/projectApi';
import { useDateUtils } from 'hooks/useDateUtils';
import { attendanceOf, NO_ATTENDANCE_YET } from 'utils/attendanceRate';
import { dayKeyOf, readDay } from 'utils/days';
import { projectZone } from 'utils/projectZone';
import axios from 'utils/axios';
import { refusalText } from 'utils/refusalText';
import NotLoaded from 'components/NotLoaded';
import dynamic from 'next/dynamic';

const ReportDownloadButton = dynamic(
  () => import('./ReportDownloadButton'),
  { ssr: false, loading: () => <CircularProgress size={16} /> }
);

// Function to extract session notes from events and group by date
const transformEventsToMockDailyNotes = (events, project, timeZone) => {
  if (!events || !Array.isArray(events)) return [];

  // Get lead instructor from project
  const projectInstructor = project?.project_instructors?.find(
    pi => pi.instructorType === 'lead' || pi.instructorType === 'main' || pi.role === 'lead' || pi.role === 'main'
  ) || project?.project_instructors?.[0];

  const projectAuthor = projectInstructor?.instructor
    ? `${projectInstructor.instructor.firstName || ''} ${projectInstructor.instructor.lastName || ''}`.trim()
    : 'No Instructor';
  const projectAuthorRole = projectInstructor?.instructorType || projectInstructor?.role || 'Instructor';

  // Group events by date
  const eventsByDate = {};
  events.forEach(event => {
    if (event?.start) {
      const dateKey = dayKeyOf(event.start, timeZone);
      if (!eventsByDate[dateKey]) {
        eventsByDate[dateKey] = [];
      }
      eventsByDate[dateKey].push(event);
    }
  });

  // Transform grouped events into daily notes
  const dailyNotes = Object.entries(eventsByDate)
    .map(([date, dayEvents]) => {
      // Calculate aggregate data for the day
      const totalAttendance = dayEvents.reduce((sum, e) => {
        return sum + (e.event_attendees?.filter(a => a.attendance_status === 'present')?.length || 0);
      }, 0);
      const totalParticipants = dayEvents.reduce((sum, e) => {
        return sum + (e.event_attendees?.length || 0);
      }, 0);

      // Use project instructor as the author
      const author = projectAuthor;
      const authorRole = projectAuthorRole;

      // Collect session notes from all events of the day with time and title
      const sessionNotesArray = dayEvents
        .filter(e => e?.extendedProps?.notes)
        .map(e => {
          const eventStart = new Date(e.start);
          const timeStr = eventStart.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
            timeZone
          });
          return `[${timeStr}] ${e.title}:\n${e.extendedProps.notes}`;
        })
        .join('\n\n');

      // Combine all key highlights from events
      const keyHighlights = [];
      dayEvents.forEach(event => {
        if (event?.extendedProps?.keyTopicsCovered && Array.isArray(event.extendedProps.keyTopicsCovered)) {
          keyHighlights.push(...event.extendedProps.keyTopicsCovered);
        }
      });

      // Combine all challenges
      const challenges = [];
      dayEvents.forEach(event => {
        if (event?.extendedProps?.challenges && Array.isArray(event.extendedProps.challenges)) {
          challenges.push(...event.extendedProps.challenges);
        }
      });

      // Combine follow-up actions
      const nextSteps = [];
      dayEvents.forEach(event => {
        if (event?.extendedProps?.followUpActions && Array.isArray(event.extendedProps.followUpActions)) {
          nextSteps.push(...event.extendedProps.followUpActions);
        }
      });

      return {
        id: date,
        date: date,
        title: `Day Training - ${dayEvents.map(e => e.title).join(', ')}`,
        author: author,
        authorRole: authorRole,
        mood: totalAttendance / totalParticipants > 0.8 ? 'positive' : 'neutral',
        attendance: totalAttendance,
        totalParticipants: totalParticipants,
        keyHighlights: keyHighlights.length > 0 ? keyHighlights : [
          'Session conducted successfully',
          'Participants engaged with training material'
        ],
        challenges: challenges.length > 0 ? challenges : [
          'Minor technical setup delays',
          'Some participants needed additional clarification on key concepts'
        ],
        sessionNotes: sessionNotesArray || 'No session notes recorded for this day.',
        nextSteps: nextSteps.length > 0 ? nextSteps : [],
        metrics: {
          overallProgress: 0,
          participantEngagement: Math.round((totalAttendance / totalParticipants) * 100) || 0,
          contentCompletion: 0
        },
        tags: []
      };
    })
    .sort((a, b) => new Date(b.date) - new Date(a.date)); // Sort newest first

  return dailyNotes;
};

const DailyNotes = ({ project }) => {
  const theme = useTheme();
  const dispatch = useDispatch();
  const dateUtils = useDateUtils();

  // Get events from normalized Redux store (CQRS architecture)
  const events = useSelector(selectAllEvents);

  // A session belongs to the day it has in the project's time zone, or on this clock while the project has none
  const savedTimeZone = useSelector((state) => state.projectSettings?.settings?.timezone);
  const { timeZone } = projectZone(savedTimeZone || project?.project_settings?.timezone);

  // Fetch daily notes from database via RTK Query
  const { currentData: dailyNotesData, isError: notesFailed, refetch: askNotes } = useGetDailyTrainingNotesQuery(
    { projectId: project?.id },
    { skip: !project?.id, refetchOnMountOrArgChange: TAB_ASKS_AFTER }
  );

  // Get daily notes from Redux entity store
  const dailyNotesFromDb = useSelector((state) => selectDailyNotesByProject(state, project?.id));

  // Merge database notes with event-derived session notes
  const notes = useMemo(() => {
    // First, get all event-based notes (which contain session notes from events)
    const eventNotes = transformEventsToMockDailyNotes(events, project, timeZone);

    // Create maps for efficient lookup
    const eventNotesMap = new Map(eventNotes.map(note => [note.date, note]));
    const dbNotesMap = new Map(
      (dailyNotesFromDb || []).map(note => {
        const dateStr = dayKeyOf(readDay(note.date));
        return [dateStr, note];
      })
    );

    // Get all unique dates from both sources
    const allDates = new Set([
      ...eventNotesMap.keys(),
      ...dbNotesMap.keys()
    ]);

    // Merge notes from both sources for each date
    const mergedNotes = Array.from(allDates).map(date => {
      const eventNote = eventNotesMap.get(date);
      const dbNote = dbNotesMap.get(date);

      return {
        id: dbNote?.id || `event-${date}`,
        // Highlights and challenges are saved; the rest of the day comes from its sessions
        isSaved: Boolean(dbNote),
        date: date,
        title: `Training Notes - ${dateUtils.formatDateStandard(date)}`,
        author: dbNote?.author || eventNote?.author || 'Unknown',
        authorRole: dbNote?.authorRole || eventNote?.authorRole || 'Instructor',
        mood: eventNote?.mood || 'neutral',
        attendance: eventNote?.attendance || 0,
        totalParticipants: eventNote?.totalParticipants || 0,
        keyHighlights: dbNote?.keyHighlights || [],
        challenges: dbNote?.challenges || [],
        // Session notes always come from events (read-only, not stored in DB)
        sessionNotes: eventNote?.sessionNotes || '',
        nextSteps: eventNote?.nextSteps || [],
        metrics: eventNote?.metrics || {
          overallProgress: 0,
          participantEngagement: 0,
          contentCompletion: 0
        },
        tags: eventNote?.tags || []
      };
    });

    // Sort by date descending (most recent first)
    return mergedNotes.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [dailyNotesFromDb, events, dateUtils, project, timeZone]);

  const [selectedNote, setSelectedNote] = useState(null);
  const [anchorEl, setAnchorEl] = useState(null);
  const editWhenMenuCloses = useRef(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteDailyNote, { isLoading: isDeleting }] = useDeleteDailyTrainingNotesMutation();
  const [currentNoteIndex, setCurrentNoteIndex] = useState(0);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const isLeavingDay = useRef(false);
  const runningSaves = useRef({});
  const [isCopying, setIsCopying] = useState(false);
  const [editingHighlight, setEditingHighlight] = useState(null);
  const [editingChallenge, setEditingChallenge] = useState(null);
  const [newHighlightValue, setNewHighlightValue] = useState('');
  const [newChallengeValue, setNewChallengeValue] = useState('');
  const [editHighlightValue, setEditHighlightValue] = useState('');
  const [editChallengeValue, setEditChallengeValue] = useState('');
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [hasInitialized, setHasInitialized] = useState(false);
  const [regenerateDialogOpen, setRegenerateDialogOpen] = useState(false);
  const [smartPulseInfo, setSmartPulseInfo] = useState(null);

  // AI Settings state
  const [aiSettingsAnchor, setAiSettingsAnchor] = useState(null);
  const [aiSettings, setAiSettings] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('edwind_ai_settings');
        if (saved) return JSON.parse(saved);
      } catch (e) { /* ignore */ }
    }
    return { tone: 'natural', customTone: '', language: 'auto' };
  });

  const updateAiSettings = (updates) => {
    setAiSettings(prev => {
      const next = { ...prev, ...updates };
      try { localStorage.setItem('edwind_ai_settings', JSON.stringify(next)); } catch (e) { /* ignore */ }
      return next;
    });
  };

  // Training Report state
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [reportLanguage, setReportLanguage] = useState('en');
  const [reportData, setReportData] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);

  const handleGenerateReport = async () => {
    if (!project?.id) return;
    setReportLoading(true);
    setReportData(null);
    try {
      const response = await axios.get(`/api/projects/training-report-data?projectId=${project.id}`);
      setReportData(response.data.data);
    } catch (error) {
      console.error('Failed to fetch report data:', error);
      dispatch(openSnackbar({
        open: true,
        message: refusalText(error, 'Failed to generate report data'),
        variant: 'alert',
        alert: { color: 'error' },
        close: false
      }));
    } finally {
      setReportLoading(false);
    }
  };

  // Parking Lot state
  const [parkingLotItems, setParkingLotItems] = useState([]);
  const [parkingLotLoading, setParkingLotLoading] = useState(false);
  const [parkingLotFailed, setParkingLotFailed] = useState(false);
  const [newParkingLotItem, setNewParkingLotItem] = useState({ type: 'issue', title: '' });
  const [isAddingParkingLotItem, setIsAddingParkingLotItem] = useState(false);
  const [savingParkingLotItem, setSavingParkingLotItem] = useState(false);

  // Fetch parking lot items
  useEffect(() => {
    if (project?.id) {
      fetchParkingLotItems();
    }
  }, [project?.id]);

  const fetchParkingLotItems = async () => {
    if (!project?.id) return;
    try {
      setParkingLotLoading(true);
      setParkingLotFailed(false);
      const response = await axios.get(`/api/projects/parking-lot?projectId=${project.id}`);
      setParkingLotItems(response.data || []);
    } catch (error) {
      console.error('Error fetching parking lot items:', error);
      setParkingLotFailed(true);
    } finally {
      setParkingLotLoading(false);
    }
  };

  const handleAddParkingLotItem = async () => {
    if (!newParkingLotItem.title.trim() || !project?.id) return;

    setSavingParkingLotItem(true);
    try {
      const response = await axios.post(`/api/projects/parking-lot?projectId=${project.id}`, {
        items: [{
          type: newParkingLotItem.type,
          title: newParkingLotItem.title.trim(),
          description: null
        }]
      });

      setParkingLotItems(response.data.items || []); // all of the project's, not only the new one
      setParkingLotFailed(false);
      setNewParkingLotItem({ type: 'issue', title: '' });
      setIsAddingParkingLotItem(false);

      dispatch(openSnackbar({
        open: true,
        message: 'Item added to parking lot',
        variant: 'alert',
        alert: { color: 'success' }
      }));
    } catch (error) {
      console.error('Error adding parking lot item:', error);
      dispatch(openSnackbar({
        open: true,
        message: refusalText(error, 'Failed to add item'),
        variant: 'alert',
        alert: { color: 'error' }
      }));
    } finally {
      setSavingParkingLotItem(false);
    }
  };

  const handleToggleParkingLotStatus = async (item) => {
    const newStatus = item.status === 'resolved' ? 'open' : 'resolved';
    try {
      const response = await axios.put(
        `/api/projects/parking-lot?projectId=${project.id}&id=${item.id}`,
        { status: newStatus }
      );

      setParkingLotItems(parkingLotItems.map(i =>
        i.id === item.id ? response.data : i
      ));
    } catch (error) {
      console.error('Error updating parking lot item:', error);
      dispatch(openSnackbar({
        open: true,
        message: refusalText(error, 'Failed to update item'),
        variant: 'alert',
        alert: { color: 'error' }
      }));
    }
  };

  const handleDeleteParkingLotItem = async (id) => {
    try {
      await axios.delete(`/api/projects/parking-lot?projectId=${project.id}&id=${id}`);
      setParkingLotItems(parkingLotItems.filter(i => i.id !== id));

      dispatch(openSnackbar({
        open: true,
        message: 'Item removed from parking lot',
        variant: 'alert',
        alert: { color: 'success' }
      }));
    } catch (error) {
      console.error('Error deleting parking lot item:', error);
      dispatch(openSnackbar({
        open: true,
        message: refusalText(error, 'Failed to delete item'),
        variant: 'alert',
        alert: { color: 'error' }
      }));
    }
  };

  // Filter parking lot items - show only open items
  const openParkingLotItems = parkingLotItems.filter(item => item.status !== 'resolved');

  // Initialize to today's note on first load
  useEffect(() => {
    if (notes.length > 0 && !hasInitialized) {
      const today = dayKeyOf(new Date());
      const todayIndex = notes.findIndex(note => note.date === today);

      if (todayIndex !== -1) {
        setCurrentNoteIndex(todayIndex);
      } else {
        // If no note for today, find the closest date (most recent that's not in the future)
        const closestIndex = notes.findIndex(note => note.date <= today);
        if (closestIndex !== -1) {
          setCurrentNoteIndex(closestIndex);
        }
      }
      setHasInitialized(true);
    }
  }, [notes, hasInitialized]);

  // A deleted note can be the last one in the list
  useEffect(() => {
    if (notes.length > 0 && currentNoteIndex >= notes.length) {
      setCurrentNoteIndex(notes.length - 1);
    }
  }, [notes.length, currentNoteIndex]);

  // An open field belongs to the day it was opened on: left open, it would save over the next day's text
  const currentDate = notes[currentNoteIndex]?.date;
  useEffect(() => {
    setEditingHighlight(null);
    setEditingChallenge(null);
  }, [currentDate]);

  // Keyboard navigation (matches visual direction: left=older, right=newer)
  useEffect(() => {
    const handleKeyDown = (event) => {
      // In a text field, the arrows move the cursor
      if (event.target.closest?.('input, textarea')) return;

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goToNextNote(); // Left goes to older (higher index)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goToPreviousNote(); // Right goes to newer (lower index)
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }); // No list: the handler needs the current days and the text that is open

  const getMoodIcon = (mood) => {
    switch(mood) {
      case 'positive':
        return <TrendingUp sx={{ color: 'success.main' }} />;
      case 'negative':
        return <TrendingDown sx={{ color: 'error.main' }} />;
      default:
        return <Warning sx={{ color: 'warning.main' }} />;
    }
  };

  const getMoodColor = (mood) => {
    switch(mood) {
      case 'positive':
        return 'success';
      case 'negative':
        return 'error';
      default:
        return 'warning';
    }
  };

  // Use centralized date formatting
  const formatDate = dateUtils.formatDate;

  const handleMenuClick = (event, note) => {
    setAnchorEl(event.currentTarget);
    setSelectedNote(note);
  };

  const handleMenuClose = () => {
    setAnchorEl(null);
  };

  const handleEdit = () => {
    editWhenMenuCloses.current = true;
    handleMenuClose();
  };

  // The highlights and challenges are edited right on the page: open the first one, or an empty highlight.
  // The menu hands the focus back as it closes, so this waits for that to be over.
  const handleMenuClosed = () => {
    if (!editWhenMenuCloses.current) return;
    editWhenMenuCloses.current = false;

    // Keep what someone is already typing
    if (editingHighlight !== null || editingChallenge !== null) return;

    if (currentNote.keyHighlights.length > 0) {
      setEditHighlightValue(currentNote.keyHighlights[0]);
      setEditingHighlight(0);
    } else if (currentNote.challenges.length > 0) {
      setEditChallengeValue(currentNote.challenges[0]);
      setEditingChallenge(0);
    } else {
      setNewHighlightValue('');
      setEditingHighlight('new');
    }
  };

  const handleDeleteClick = () => {
    setDeleteDialogOpen(true);
    handleMenuClose();
  };

  const handleDelete = async () => {
    try {
      await deleteDailyNote({ projectId: project.id, date: selectedNote.date }).unwrap();
      dispatch(openSnackbar({
        open: true,
        message: 'Daily note deleted',
        variant: 'alert',
        alert: { color: 'success' }
      }));
    } catch (error) {
      console.error('Error deleting daily note:', error);
      dispatch(openSnackbar({
        open: true,
        message: refusalText(error, 'Failed to delete the daily note'),
        variant: 'alert',
        alert: { color: 'error' }
      }));
    }
    setDeleteDialogOpen(false);
  };

  // Enter, the save button and changing the day can come right after each other: they share one save
  const saveOnce = (field, save) => {
    if (!runningSaves.current[field]) {
      runningSaves.current[field] = save().finally(() => {
        runningSaves.current[field] = null;
      });
    }
    return runningSaves.current[field];
  };

  // Saves the open highlight and closes its field. An empty or unchanged one just closes.
  // Resolves to false when the save failed: the field then stays open with its text.
  const saveHighlight = () =>
    saveOnce('highlight', async () => {
      if (editingHighlight === null) return true;

      const isNew = editingHighlight === 'new';
      const text = (isNew ? newHighlightValue : editHighlightValue).trim();
      const day = { projectId: project.id, date: currentNote.date };
      try {
        if (text && isNew) {
          await dispatch(addKeyHighlight({ ...day, highlight: text })).unwrap();
        } else if (text && text !== currentNote.keyHighlights[editingHighlight]) {
          await dispatch(updateKeyHighlight({ ...day, index: editingHighlight, newText: text })).unwrap();
        }
      } catch (error) {
        console.error('Failed to save key highlight:', error);
        return false;
      }
      setEditingHighlight(null);
      setNewHighlightValue('');
      setEditHighlightValue('');
      return true;
    });

  // The same for the open challenge
  const saveChallenge = () =>
    saveOnce('challenge', async () => {
      if (editingChallenge === null) return true;

      const isNew = editingChallenge === 'new';
      const text = (isNew ? newChallengeValue : editChallengeValue).trim();
      const day = { projectId: project.id, date: currentNote.date };
      try {
        if (text && isNew) {
          await dispatch(addChallenge({ ...day, challenge: text })).unwrap();
        } else if (text && text !== currentNote.challenges[editingChallenge]) {
          await dispatch(updateChallenge({ ...day, index: editingChallenge, newText: text })).unwrap();
        }
      } catch (error) {
        console.error('Failed to save challenge:', error);
        return false;
      }
      setEditingChallenge(null);
      setNewChallengeValue('');
      setEditChallengeValue('');
      return true;
    });

  // Text still open belongs to this day: save it here first, and stay if that fails.
  // One after the other, because each save sends the whole day.
  const changeDay = async (nextIndex) => {
    if (isTransitioning || isLeavingDay.current) return;

    isLeavingDay.current = true;
    const saved = (await saveHighlight()) && (await saveChallenge());
    isLeavingDay.current = false;
    if (!saved) return;

    setIsTransitioning(true);
    setTimeout(() => {
      setCurrentNoteIndex(nextIndex);
      setIsTransitioning(false);
    }, 150);
  };

  const goToNextNote = () => {
    if (notes.length <= 1) return;
    changeDay((prev) => (prev + 1) % notes.length);
  };

  const goToPreviousNote = () => {
    if (notes.length <= 1) return;
    changeDay((prev) => (prev - 1 + notes.length) % notes.length);
  };

  const goToSpecificNote = (index) => {
    if (index === currentNoteIndex) return;
    changeDay(index);
  };

  // Go to today's note
  const goToToday = () => {
    const today = dayKeyOf(new Date());
    const todayIndex = notes.findIndex(note => note.date === today);

    if (todayIndex !== -1) {
      goToSpecificNote(todayIndex);
    } else {
      // If no note for today, find the closest date
      const closestIndex = notes.findIndex(note => note.date <= today);
      if (closestIndex !== -1) {
        goToSpecificNote(closestIndex);
      }
    }
  };

  // Format note for email
  const formatNoteForEmail = (note) => {
    const formattedDate = dateUtils.formatDateLong(note.date);

    let emailText = `${note.title}\n`;
    emailText += `${formattedDate}\n\n`;

    // Key Highlights
    emailText += `Key Highlights:\n`;
    note.keyHighlights.forEach((highlight, index) => {
      emailText += `- ${highlight}\n`;
    });
    emailText += `\n`;

    // Challenges (if any)
    if (note.challenges && note.challenges.length > 0) {
      emailText += `Challenges:\n`;
      note.challenges.forEach((challenge, index) => {
        emailText += `- ${challenge}\n`;
      });
      emailText += `\n`;
    }

    // Session Notes (if any)
    if (note.sessionNotes) {
      emailText += `Session Notes:\n`;
      emailText += `${note.sessionNotes}\n`;
    }

    return emailText;
  };

  // Copy note to clipboard
  const copyNoteToClipboard = async (note) => {
    if (isCopying) return;

    setIsCopying(true);
    try {
      const formattedText = formatNoteForEmail(note);
      await navigator.clipboard.writeText(formattedText);

      dispatch(openSnackbar({
        open: true,
        message: 'Daily note copied to clipboard! Ready to paste in your email.',
        variant: 'alert',
        alert: {
          color: 'success',
          variant: 'filled'
        }
      }));
    } catch (error) {
      console.error('Failed to copy to clipboard:', error);

      dispatch(openSnackbar({
        open: true,
        message: 'Failed to copy to clipboard. Please try again.',
        variant: 'alert',
        alert: {
          color: 'error',
          variant: 'filled'
        }
      }));
    } finally {
      setTimeout(() => setIsCopying(false), 1000);
    }
  };

  // Summarize session notes with AI
  const handleSummarizeWithAI = async () => {
    if (isSummarizing || !currentNote?.sessionNotes) return;

    setRegenerateDialogOpen(false);
    setIsSummarizing(true);
    try {
      // Build attendance data from events for the current note's date
      const dayEvents = events.filter(event => dayKeyOf(event.start, timeZone) === currentNote.date);

      // Calculate attendance stats from events
      let present = 0;
      let late = 0;
      let absent = 0;
      const absentNames = [];

      dayEvents.forEach(event => {
        if (event.event_attendees?.length > 0) {
          event.event_attendees.forEach(attendee => {
            const status = attendee.attendance_status || 'scheduled';
            if (status === 'present') {
              present++;
            } else if (status === 'late') {
              late++;
            } else if (status === 'absent') {
              absent++;
              // Get absent participant name
              const participant = attendee.enrollee?.participant;
              if (participant) {
                const name = `${participant.firstName || ''} ${participant.lastName || ''}`.trim();
                if (name && !absentNames.includes(name)) {
                  absentNames.push(name);
                }
              }
            }
          });
        }
      });

      // Build attendance data object (only if somebody is marked)
      const { marked } = attendanceOf({ present, late, absent });
      const attendanceData = marked > 0 ? {
        present,
        late,
        absent,
        total: marked,
        absentNames
      } : null;

      // Include parking lot items in the AI summarization
      const parkingLotData = parkingLotItems.length > 0 ? parkingLotItems : null;

      const result = await dispatch(summarizeWithAI({
        projectId: project.id,
        date: currentNote.date,
        sessionNotes: currentNote.sessionNotes,
        attendanceData,
        parkingLotItems: parkingLotData,
        tone: aiSettings.tone,
        customTone: aiSettings.customTone,
        language: aiSettings.language
      })).unwrap();
      if (result?.smartPulse) {
        setSmartPulseInfo(result.smartPulse);
      }
    } catch (error) {
      console.error('Failed to summarize with AI:', error);
    } finally {
      setIsSummarizing(false);
    }
  };

  const currentNote = notes[currentNoteIndex];

  // Check if current note has existing AI-generated content
  const hasExistingAIContent = currentNote?.keyHighlights?.length > 0 || currentNote?.challenges?.length > 0;

  // Fetch SmartPulse usage info
  const fetchSmartPulseUsage = async () => {
    try {
      const res = await axios.get('/api/ai/smartpulse-usage');
      if (res.data?.smartPulse) {
        setSmartPulseInfo(res.data.smartPulse);
      }
    } catch (e) {
      // Non-critical, silently ignore
    }
  };

  // Handle click on summarize button - show dialog if content exists
  const handleSummarizeClick = () => {
    if (isSummarizing || !currentNote?.sessionNotes) return;

    if (hasExistingAIContent) {
      fetchSmartPulseUsage();
      setRegenerateDialogOpen(true);
    } else {
      handleSummarizeWithAI();
    }
  };

  // Calculate real attendance data from events for the current note
  const currentNoteAttendance = useMemo(() => {
    if (!currentNote || !events) return attendanceOf();

    const dayEvents = events.filter(event => dayKeyOf(event.start, timeZone) === currentNote.date);

    // Calculate attendance from events
    let present = 0;
    let late = 0;
    let absent = 0;

    dayEvents.forEach(event => {
      if (event.event_attendees?.length > 0) {
        event.event_attendees.forEach(attendee => {
          const status = attendee.attendance_status || 'scheduled';
          if (status === 'present') {
            present++;
          } else if (status === 'late') {
            late++;
          } else if (status === 'absent') {
            absent++;
          }
        });
      }
    });

    return attendanceOf({ present, late, absent });
  }, [currentNote, events]);

  // Check if current note is today
  const isCurrentNoteToday = useMemo(() => {
    if (!currentNote) return false;
    return currentNote.date === dayKeyOf(new Date());
  }, [currentNote]);

  // Get the actual database note for the current date to ensure we have latest data
  const currentDbNote = useMemo(() => {
    if (!currentNote || !dailyNotesFromDb) return null;
    return dailyNotesFromDb.find(note => dayKeyOf(readDay(note.date)) === currentNote.date);
  }, [currentNote, dailyNotesFromDb]);

  return (
    <Paper sx={{ p: 3, bgcolor: 'background.paper' }}>
      <Stack
        direction="row"
        useFlexGap
        sx={{
          flexWrap: { xs: 'wrap', sm: 'nowrap' },
          rowGap: 2,
          alignItems: "center",
          justifyContent: "space-between",
          mb: 3
        }}>
        <Stack direction="row" spacing={1} sx={{
          alignItems: "center"
        }}>
          <Note sx={{ color: 'primary.main' }} />
          <Typography variant="h6" sx={{
            fontWeight: "bold"
          }}>Daily Training Notes</Typography>
          {dailyNotesData && (
            <Chip
              label={`${notes.length} entries`}
              size="small"
              variant="outlined"
              sx={{ ml: 1 }}
            />
          )}
        </Stack>
        <Stack direction="row" spacing={1}>
          <Tooltip title="Download complete training report as PDF">
            <Button
              startIcon={<Download />}
              variant="outlined"
              size="small"
              onClick={() => { setReportDialogOpen(true); setReportData(null); }}
              disabled={notes.length === 0}
              sx={{
                '&:hover': {
                  bgcolor: 'action.hover',
                  borderColor: 'primary.main'
                }
              }}
            >
              Report
            </Button>
          </Tooltip>
          <Tooltip title="Copy current note to clipboard for email">
            <Button
              startIcon={<ContentCopy />}
              variant="outlined"
              size="small"
              onClick={() => copyNoteToClipboard(currentNote)}
              disabled={!currentNote || !dailyNotesData || isCopying}
              sx={{
                '&:hover': {
                  bgcolor: 'action.hover',
                  borderColor: 'primary.main'
                }
              }}
            >
              {isCopying ? 'Copying...' : 'Copy'}
            </Button>
          </Tooltip>
        </Stack>
      </Stack>

      {/* Each save sends the whole day: without the saved notes, the first new word would take the place of them all */}
      {!dailyNotesData && (notesFailed
        ? <NotLoaded what="The daily notes" onRetry={askNotes} />
        : <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress size={32} /></Box>)}

      {/* Carousel Navigation */}
      {dailyNotesData && notes.length > 0 && (
        <Box sx={{ position: 'relative' }}>
          {/* Navigation Controls */}
          <Stack
            direction="row"
            sx={{
              alignItems: "center",
              justifyContent: "space-between",
              mb: 2
            }}>
            {/* Left arrow goes to older notes (higher index since sorted newest first) */}
            <IconButton
              onClick={goToNextNote}
              disabled={notes.length <= 1 || isTransitioning}
              sx={{
                bgcolor: 'background.default',
                border: '1px solid',
                borderColor: 'divider',
                transition: 'all 0.2s',
                '&:hover': {
                  bgcolor: 'action.hover',
                  borderColor: 'primary.main',
                  transform: 'scale(1.05)'
                },
                '&:disabled': {
                  bgcolor: 'action.disabledBackground',
                  borderColor: 'divider'
                }
              }}
            >
              <ChevronLeft />
            </IconButton>
            
            <Stack direction="row" spacing={1} sx={{
              alignItems: "center"
            }}>
              <Tooltip title="Go to today's note">
                <Button
                  size="small"
                  variant={isCurrentNoteToday ? 'contained' : 'outlined'}
                  onClick={goToToday}
                  disabled={isTransitioning}
                  sx={{
                    minWidth: 'auto',
                    px: 1.5,
                    py: 0.5,
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    borderRadius: 1,
                    textTransform: 'none'
                  }}
                >
                  Today
                </Button>
              </Tooltip>
              <Tooltip title="Use ← → arrow keys to navigate" placement="top">
                <Typography
                  variant="body2"
                  sx={{
                    color: "text.secondary",
                    cursor: 'help'
                  }}>
                  {currentNoteIndex + 1} of {notes.length}
                </Typography>
              </Tooltip>
              {/* Progress dots */}
              <Stack direction="row" spacing={0.5}>
                {notes.map((_, index) => (
                  <Box
                    key={index}
                    onClick={() => goToSpecificNote(index)}
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      bgcolor: index === currentNoteIndex ? 'primary.main' : 'divider',
                      cursor: 'pointer',
                      transition: 'all 0.3s',
                      transform: index === currentNoteIndex ? 'scale(1.2)' : 'scale(1)',
                      '&:hover': {
                        bgcolor: index === currentNoteIndex ? 'primary.dark' : 'action.hover',
                        transform: 'scale(1.3)'
                      }
                    }}
                  />
                ))}
              </Stack>
            </Stack>

            {/* Right arrow goes to newer notes (lower index since sorted newest first) */}
            <IconButton
              onClick={goToPreviousNote}
              disabled={notes.length <= 1 || isTransitioning}
              sx={{
                bgcolor: 'background.default',
                border: '1px solid',
                borderColor: 'divider',
                transition: 'all 0.2s',
                '&:hover': {
                  bgcolor: 'action.hover',
                  borderColor: 'primary.main',
                  transform: 'scale(1.05)'
                },
                '&:disabled': {
                  bgcolor: 'action.disabledBackground',
                  borderColor: 'divider'
                }
              }}
            >
              <ChevronRight />
            </IconButton>
          </Stack>

          {/* Current Note Display */}
          {currentNote && (
            <Collapse in={!isTransitioning} timeout={300}>
              <Card 
                sx={{ 
                  bgcolor: 'background.paper',
                  border: '1px solid',
                  borderColor: 'divider',
                  borderRadius: 0,
                  transition: 'all 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
                  transform: isTransitioning ? 'translateY(-10px)' : 'translateY(0)',
                  opacity: isTransitioning ? 0.7 : 1,
                  boxShadow: isTransitioning ? 'none' : '0 2px 8px rgba(0,0,0,0.05)'
                }}
              >
                <CardContent>
                  <Stack
                    direction="row"
                    sx={{
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      mb: 2
                    }}>
                    <Box sx={{
                      flex: 1,
                      minWidth: { xs: 0, sm: 'auto' }
                    }}>
                      <Stack
                        direction="row"
                        spacing={1}
                        useFlexGap
                        sx={{
                          flexWrap: { xs: 'wrap', sm: 'nowrap' },
                          alignItems: "center",
                          mb: 1
                        }}>
                        <Chip 
                          label={formatDate(currentNote.date)}
                          size="small" 
                          color="primary"
                          icon={<CalendarToday />}
                        />
                        <Typography
                          variant="caption"
                          sx={{
                            color: "text.secondary",
                            display: 'flex',
                            alignItems: 'center',
                            gap: 0.5
                          }}>
                          by {currentNote.author} • {currentNote.authorRole} •
                          <Groups sx={{ fontSize: 14, ml: 0.5 }} />
                          Attendance: {currentNoteAttendance.marked > 0 ? `${currentNoteAttendance.came}/${currentNoteAttendance.marked}` : NO_ATTENDANCE_YET}
                        </Typography>
                      </Stack>
                      <Typography variant="h6" gutterBottom sx={{
                        fontWeight: "bold"
                      }}>
                        {currentNote.title}
                      </Typography>
                    </Box>
                    <IconButton size="small" onClick={(e) => handleMenuClick(e, currentNote)}>
                      <MoreVert />
                    </IconButton>
                  </Stack>

                  {/* Key Highlights */}
                  <Box sx={{
                    mb: 2
                  }}>
                    <Typography
                      variant="subtitle2"
                      gutterBottom
                      sx={{
                        fontWeight: "bold",
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.5,
                        justifyContent: 'space-between'
                      }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <CheckCircle sx={{ fontSize: 18, color: 'success.main' }} />
                        Key Highlights
                      </Box>
                      <IconButton
                        size="small"
                        onClick={() => {
                          setEditingHighlight('new');
                          setNewHighlightValue('');
                        }}
                      >
                        <Add sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Typography>
                    <Stack spacing={0.5} sx={{ pl: 3 }}>
                      {currentNote.keyHighlights.map((highlight, index) => (
                        <Box key={index}>
                          {editingHighlight === index ? (
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                              <Typography variant="body2" sx={{
                                color: "text.secondary"
                              }}>•</Typography>
                              <TextField
                                size="small"
                                fullWidth
                                autoFocus
                                value={editHighlightValue}
                                onChange={(e) => setEditHighlightValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && editHighlightValue.trim()) {
                                    saveHighlight();
                                  } else if (e.key === 'Escape') {
                                    setEditingHighlight(null);
                                    setEditHighlightValue('');
                                  }
                                }}
                                placeholder="Edit highlight..."
                                sx={{ flex: 1 }}
                              />
                              <Tooltip title="Save">
                                <span>
                                  <IconButton
                                    size="small"
                                    color="success"
                                    disabled={!editHighlightValue.trim()}
                                    onClick={saveHighlight}
                                  >
                                    <CheckCircle sx={{ fontSize: 16 }} />
                                  </IconButton>
                                </span>
                              </Tooltip>
                              <Tooltip title="Cancel">
                                <IconButton
                                  size="small"
                                  onClick={() => {
                                    setEditingHighlight(null);
                                    setEditHighlightValue('');
                                  }}
                                >
                                  <Close sx={{ fontSize: 16 }} />
                                </IconButton>
                              </Tooltip>
                            </Box>
                          ) : (
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, '&:hover .action-btns': { opacity: 1 } }}>
                              <Typography
                                variant="body2"
                                sx={{
                                  color: "text.secondary",
                                  flex: 1
                                }}>
                                • {highlight}
                              </Typography>
                              <Box className="action-btns" sx={{ display: 'flex', gap: 0.5, opacity: 0, transition: 'opacity 0.2s' }}>
                                <Tooltip title="Edit">
                                  <IconButton
                                    size="small"
                                    onClick={() => {
                                      setEditingHighlight(index);
                                      setEditHighlightValue(highlight);
                                    }}
                                  >
                                    <Edit sx={{ fontSize: 14 }} />
                                  </IconButton>
                                </Tooltip>
                                <Tooltip title="Delete">
                                  <IconButton
                                    size="small"
                                    onClick={async () => {
                                      try {
                                        await dispatch(removeKeyHighlight({
                                          projectId: project.id,
                                          date: currentNote.date,
                                          index
                                        })).unwrap();
                                      } catch (error) {
                                        console.error('Failed to remove key highlight:', error);
                                      }
                                    }}
                                  >
                                    <Close sx={{ fontSize: 14 }} />
                                  </IconButton>
                                </Tooltip>
                              </Box>
                            </Box>
                          )}
                        </Box>
                      ))}
                      {editingHighlight === 'new' && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Typography variant="body2" sx={{
                            color: "text.secondary"
                          }}>•</Typography>
                          <TextField
                            size="small"
                            fullWidth
                            autoFocus
                            value={newHighlightValue}
                            onChange={(e) => setNewHighlightValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && newHighlightValue.trim()) {
                                saveHighlight();
                              } else if (e.key === 'Escape') {
                                setEditingHighlight(null);
                                setNewHighlightValue('');
                              }
                            }}
                            placeholder="Type new highlight..."
                            sx={{ flex: 1 }}
                          />
                          <Tooltip title="Save">
                            <span>
                              <IconButton
                                size="small"
                                color="success"
                                disabled={!newHighlightValue.trim()}
                                onClick={saveHighlight}
                              >
                                <CheckCircle sx={{ fontSize: 18 }} />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <Tooltip title="Cancel">
                            <IconButton
                              size="small"
                              color="error"
                              onClick={() => {
                                setEditingHighlight(null);
                                setNewHighlightValue('');
                              }}
                            >
                              <Close sx={{ fontSize: 18 }} />
                            </IconButton>
                          </Tooltip>
                        </Box>
                      )}
                    </Stack>
                  </Box>

                  {/* Challenges */}
                  <Box sx={{
                    mb: 2
                  }}>
                    <Typography
                      variant="subtitle2"
                      gutterBottom
                      sx={{
                        fontWeight: "bold",
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.5,
                        justifyContent: 'space-between'
                      }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <ErrorOutline sx={{ fontSize: 18, color: 'warning.main' }} />
                        Challenges
                      </Box>
                      <IconButton
                        size="small"
                        onClick={() => {
                          setEditingChallenge('new');
                          setNewChallengeValue('');
                        }}
                      >
                        <Add sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Typography>
                    <Stack spacing={0.5} sx={{ pl: 3 }}>
                      {currentNote.challenges.map((challenge, index) => (
                        <Box key={index}>
                          {editingChallenge === index ? (
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                              <Typography variant="body2" sx={{
                                color: "text.secondary"
                              }}>•</Typography>
                              <TextField
                                size="small"
                                fullWidth
                                autoFocus
                                value={editChallengeValue}
                                onChange={(e) => setEditChallengeValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && editChallengeValue.trim()) {
                                    saveChallenge();
                                  } else if (e.key === 'Escape') {
                                    setEditingChallenge(null);
                                    setEditChallengeValue('');
                                  }
                                }}
                                placeholder="Edit challenge..."
                                sx={{ flex: 1 }}
                              />
                              <Tooltip title="Save">
                                <span>
                                  <IconButton
                                    size="small"
                                    color="success"
                                    disabled={!editChallengeValue.trim()}
                                    onClick={saveChallenge}
                                  >
                                    <CheckCircle sx={{ fontSize: 16 }} />
                                  </IconButton>
                                </span>
                              </Tooltip>
                              <Tooltip title="Cancel">
                                <IconButton
                                  size="small"
                                  onClick={() => {
                                    setEditingChallenge(null);
                                    setEditChallengeValue('');
                                  }}
                                >
                                  <Close sx={{ fontSize: 16 }} />
                                </IconButton>
                              </Tooltip>
                            </Box>
                          ) : (
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, '&:hover .action-btns': { opacity: 1 } }}>
                              <Typography
                                variant="body2"
                                sx={{
                                  color: "text.secondary",
                                  flex: 1
                                }}>
                                • {challenge}
                              </Typography>
                              <Box className="action-btns" sx={{ display: 'flex', gap: 0.5, opacity: 0, transition: 'opacity 0.2s' }}>
                                <Tooltip title="Edit">
                                  <IconButton
                                    size="small"
                                    onClick={() => {
                                      setEditingChallenge(index);
                                      setEditChallengeValue(challenge);
                                    }}
                                  >
                                    <Edit sx={{ fontSize: 14 }} />
                                  </IconButton>
                                </Tooltip>
                                <Tooltip title="Delete">
                                  <IconButton
                                    size="small"
                                    onClick={async () => {
                                      try {
                                        await dispatch(removeChallenge({
                                          projectId: project.id,
                                          date: currentNote.date,
                                          index
                                        })).unwrap();
                                      } catch (error) {
                                        console.error('Failed to remove challenge:', error);
                                      }
                                    }}
                                  >
                                    <Close sx={{ fontSize: 14 }} />
                                  </IconButton>
                                </Tooltip>
                              </Box>
                            </Box>
                          )}
                        </Box>
                      ))}
                      {editingChallenge === 'new' && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Typography variant="body2" sx={{
                            color: "text.secondary"
                          }}>•</Typography>
                          <TextField
                            size="small"
                            fullWidth
                            autoFocus
                            value={newChallengeValue}
                            onChange={(e) => setNewChallengeValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && newChallengeValue.trim()) {
                                saveChallenge();
                              } else if (e.key === 'Escape') {
                                setEditingChallenge(null);
                                setNewChallengeValue('');
                              }
                            }}
                            placeholder="Type new challenge..."
                            sx={{ flex: 1 }}
                          />
                          <Tooltip title="Save">
                            <span>
                              <IconButton
                                size="small"
                                color="success"
                                disabled={!newChallengeValue.trim()}
                                onClick={saveChallenge}
                              >
                                <CheckCircle sx={{ fontSize: 18 }} />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <Tooltip title="Cancel">
                            <IconButton
                              size="small"
                              color="error"
                              onClick={() => {
                                setEditingChallenge(null);
                                setNewChallengeValue('');
                              }}
                            >
                              <Close sx={{ fontSize: 18 }} />
                            </IconButton>
                          </Tooltip>
                        </Box>
                      )}
                    </Stack>
                  </Box>

                  {/* Session Notes */}
                  <Box>
                      <Stack
                        direction="row"
                        sx={{
                          alignItems: "center",
                          justifyContent: "space-between",
                          mb: 1
                        }}>
                        <Typography
                          variant="subtitle2"
                          sx={{
                            fontWeight: "bold",
                            display: 'flex',
                            alignItems: 'center',
                            gap: 0.5,
                            fontSize: '0.95rem'
                          }}
                        >
                          <Description sx={{ fontSize: 20, color: 'info.main' }} />
                          Session Notes
                        </Typography>
                        <Stack direction="row" spacing={0.5} sx={{
                          alignItems: "center"
                        }}>
                          <Tooltip title="AI Settings">
                            <IconButton
                              size="small"
                              onClick={(e) => setAiSettingsAnchor(e.currentTarget)}
                              sx={{ color: 'text.secondary' }}
                            >
                              <Settings sx={{ fontSize: 20 }} />
                            </IconButton>
                          </Tooltip>
                          <Popover
                            open={Boolean(aiSettingsAnchor)}
                            anchorEl={aiSettingsAnchor}
                            onClose={() => setAiSettingsAnchor(null)}
                            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                            slotProps={{ paper: { sx: { p: 2.5, minWidth: 260, maxWidth: 300 } } }}
                          >
                            <Typography
                              variant="subtitle2"
                              sx={{
                                fontWeight: "bold",
                                mb: 1.5
                              }}>AI Settings</Typography>

                            {/* Tone */}
                            <FormControl component="fieldset" sx={{ mb: 2, width: '100%' }}>
                              <Typography
                                variant="caption"
                                sx={{
                                  color: "text.secondary",
                                  mb: 0.5,
                                  fontWeight: 600
                                }}>Tone</Typography>
                              <RadioGroup
                                value={aiSettings.tone}
                                onChange={(e) => updateAiSettings({ tone: e.target.value })}
                              >
                                <FormControlLabel value="natural" control={<Radio size="small" />} label="Natural" />
                                <FormControlLabel value="formal" control={<Radio size="small" />} label="Formal" />
                                <FormControlLabel value="executive" control={<Radio size="small" />} label="Executive" />
                                <FormControlLabel value="custom" control={<Radio size="small" />} label="Custom" />
                              </RadioGroup>
                              {aiSettings.tone === 'custom' && (
                                <TextField
                                  size="small"
                                  placeholder='e.g. "quebec"'
                                  value={aiSettings.customTone}
                                  onChange={(e) => updateAiSettings({ customTone: e.target.value })}
                                  fullWidth
                                  sx={{ mt: 1 }}
                                />
                              )}
                            </FormControl>

                            {/* Language */}
                            <FormControl fullWidth size="small">
                              <InputLabel>Language</InputLabel>
                              <Select
                                value={aiSettings.language}
                                label="Language"
                                onChange={(e) => updateAiSettings({ language: e.target.value })}
                              >
                                <MenuItem value="auto">Auto (English)</MenuItem>
                                <MenuItem value="en">English</MenuItem>
                                <MenuItem value="fr">French</MenuItem>
                                <MenuItem value="es">Spanish</MenuItem>
                                <MenuItem value="pt">Portuguese</MenuItem>
                                <MenuItem value="de">German</MenuItem>
                              </Select>
                            </FormControl>
                          </Popover>
                          <Tooltip title="Use AI to automatically generate Key Highlights and Challenges from Session Notes">
                            <span>
                              <Button
                                size="small"
                                variant="outlined"
                                startIcon={isSummarizing ? <CircularProgress size={16} /> : <AutoAwesome />}
                                onClick={handleSummarizeClick}
                                disabled={isSummarizing || !currentNote?.sessionNotes || currentNote.sessionNotes.trim().length < 10}
                                sx={{
                                  borderRadius: 2,
                                  textTransform: 'none',
                                  fontWeight: 600,
                                  borderColor: 'primary.main',
                                  color: 'primary.main',
                                  '&:hover': {
                                    borderColor: 'primary.dark',
                                    bgcolor: alpha(theme.palette.primary.main, 0.08)
                                  },
                                  '&.Mui-disabled': {
                                    borderColor: 'action.disabled',
                                    color: 'action.disabled'
                                  }
                                }}
                              >
                                {isSummarizing ? 'Summarizing...' : 'Summarize with AI'}
                              </Button>
                            </span>
                          </Tooltip>
                        </Stack>
                      </Stack>
                      <Box
                        sx={{
                          px: 2.5,
                          py: 2,
                          bgcolor: alpha(theme.palette.info.main, 0.08),
                          borderRadius: 1.5,
                          borderLeft: '4px solid',
                          borderColor: 'info.main',
                          boxShadow: `0 2px 4px ${alpha(theme.palette.info.main, 0.1)}`
                        }}
                      >
                        <Typography
                          variant="body1"
                          sx={{
                            whiteSpace: 'pre-line',
                            lineHeight: 1.8,
                            color: 'text.primary',
                            fontWeight: 400,
                            '& strong': {
                              fontWeight: 600
                            }
                          }}
                        >
                          {currentNote.sessionNotes ? currentNote.sessionNotes.split('\n\n').map((paragraph, idx) => {
                            // Parse each paragraph to separate time/title from note content
                            const timeMatch = paragraph.match(/^\[([^\]]+)\]\s+([^:]+):\s*(.+)$/s);

                            if (timeMatch) {
                              const [, time, title, noteContent] = timeMatch;
                              return (
                                <Box key={idx} sx={{ mb: idx < currentNote.sessionNotes.split('\n\n').length - 1 ? 1.5 : 0 }}>
                                  <Typography
                                    variant="body1"
                                    component="div"
                                    sx={{
                                      lineHeight: 1.6
                                    }}
                                  >
                                    <Typography
                                      component="span"
                                      sx={{
                                        color: 'text.secondary',
                                        fontWeight: 400,
                                        fontSize: '0.75rem',
                                        mr: 1
                                      }}
                                    >
                                      [{time}] {title}:
                                    </Typography>
                                    <Typography
                                      component="span"
                                      sx={{
                                        color: 'text.primary',
                                        fontWeight: 500,
                                        fontSize: '1.05rem'
                                      }}
                                    >
                                      {noteContent}
                                    </Typography>
                                  </Typography>
                                </Box>
                              );
                            }

                            // Fallback for non-matching format
                            return (
                              <Typography key={idx} sx={{ mb: idx < currentNote.sessionNotes.split('\n\n').length - 1 ? 1.5 : 0 }}>
                                {paragraph}
                              </Typography>
                            );
                          }) : (
                            <Typography
                              variant="body2"
                              sx={{
                                color: "text.secondary",
                                fontStyle: 'italic'
                              }}>
                              No session notes recorded for this day.
                            </Typography>
                          )}
                        </Typography>
                      </Box>
                    </Box>

                  {/* Parking Lot Section */}
                  <Box sx={{ mt: 3 }}>
                    <Typography
                      variant="subtitle2"
                      sx={{
                        fontWeight: "bold",
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 0.5,
                        mb: 1
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <LocalParking sx={{ fontSize: 20, color: 'secondary.main' }} />
                        Parking Lot
                        {openParkingLotItems.length > 0 && (
                          <Chip
                            label={openParkingLotItems.length}
                            size="small"
                            color="secondary"
                            sx={{ ml: 1, height: 20, fontSize: '0.7rem' }}
                          />
                        )}
                      </Box>
                      <IconButton
                        size="small"
                        onClick={() => {
                          setIsAddingParkingLotItem(true);
                          setNewParkingLotItem({ type: 'issue', title: '' });
                        }}
                      >
                        <Add sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Typography>

                    {parkingLotLoading ? (
                      <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
                        <CircularProgress size={24} />
                      </Box>
                    ) : (
                      <Stack spacing={1} sx={{ pl: 3 }}>
                        {/* Add new item input */}
                        {isAddingParkingLotItem && (
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                            <Box
                              component="select"
                              value={newParkingLotItem.type}
                              onChange={(e) => setNewParkingLotItem({ ...newParkingLotItem, type: e.target.value })}
                              sx={{
                                px: 1,
                                py: 0.5,
                                borderRadius: 1,
                                border: '1px solid',
                                borderColor: 'divider',
                                bgcolor: 'background.paper',
                                color: 'text.primary',
                                fontSize: '0.75rem',
                                outline: 'none',
                                cursor: 'pointer',
                                '&:focus': {
                                  borderColor: 'primary.main'
                                }
                              }}
                            >
                              <option value="issue">Issue</option>
                              <option value="question">Question</option>
                            </Box>
                            <TextField
                              size="small"
                              fullWidth
                              autoFocus
                              value={newParkingLotItem.title}
                              onChange={(e) => setNewParkingLotItem({ ...newParkingLotItem, title: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && newParkingLotItem.title.trim()) {
                                  handleAddParkingLotItem();
                                } else if (e.key === 'Escape') {
                                  setIsAddingParkingLotItem(false);
                                  setNewParkingLotItem({ type: 'issue', title: '' });
                                }
                              }}
                              placeholder="Type new item..."
                              sx={{ flex: 1 }}
                            />
                            <Tooltip title="Save">
                              <span>
                                <IconButton
                                  size="small"
                                  color="success"
                                  disabled={!newParkingLotItem.title.trim() || savingParkingLotItem}
                                  onClick={handleAddParkingLotItem}
                                >
                                  {savingParkingLotItem ? (
                                    <CircularProgress size={16} />
                                  ) : (
                                    <CheckCircle sx={{ fontSize: 18 }} />
                                  )}
                                </IconButton>
                              </span>
                            </Tooltip>
                            <Tooltip title="Cancel">
                              <IconButton
                                size="small"
                                color="error"
                                onClick={() => {
                                  setIsAddingParkingLotItem(false);
                                  setNewParkingLotItem({ type: 'issue', title: '' });
                                }}
                              >
                                <Close sx={{ fontSize: 18 }} />
                              </IconButton>
                            </Tooltip>
                          </Box>
                        )}

                        {/* List of parking lot items */}
                        {parkingLotFailed ? (
                          <NotLoaded what="The parking lot" onRetry={fetchParkingLotItems} />
                        ) : openParkingLotItems.length === 0 && !isAddingParkingLotItem ? (
                          <Typography
                            variant="body2"
                            sx={{
                              color: "text.secondary",
                              fontStyle: 'italic',
                              py: 1
                            }}>
                            No open items in parking lot.
                          </Typography>
                        ) : (
                          openParkingLotItems.map((item) => {
                            const createdDate = new Date(item.reportedDate || item.createdAt);
                            const daysOpen = Math.ceil((new Date() - createdDate) / (1000 * 60 * 60 * 24));
                            const formattedDate = createdDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

                            return (
                              <Box
                                key={item.id}
                                sx={{
                                  display: 'flex',
                                  flexWrap: { xs: 'wrap', sm: 'nowrap' },
                                  alignItems: 'center',
                                  gap: 1,
                                  py: 0.5,
                                  '&:hover .action-btns': { opacity: 1 }
                                }}
                              >
                                <Tooltip title={item.type === 'issue' ? 'Issue' : 'Question'}>
                                  {item.type === 'issue' ? (
                                    <ReportProblem sx={{ fontSize: 16, color: 'error.main' }} />
                                  ) : (
                                    <HelpOutline sx={{ fontSize: 16, color: 'info.main' }} />
                                  )}
                                </Tooltip>
                                <Typography
                                  variant="body2"
                                  sx={{
                                    flex: 1,
                                    color: 'text.secondary'
                                  }}
                                >
                                  {item.title}
                                </Typography>
                                <Tooltip title={`Created on ${formattedDate}`}>
                                  <Chip
                                    label={`${daysOpen}d`}
                                    size="small"
                                    variant="outlined"
                                    color={daysOpen > 7 ? 'error' : daysOpen > 3 ? 'warning' : 'default'}
                                    sx={{ height: 20, fontSize: '0.65rem', minWidth: 32 }}
                                  />
                                </Tooltip>
                                <Chip
                                  label={item.priority}
                                  size="small"
                                  color={
                                    item.priority === 'high' ? 'error' :
                                    item.priority === 'medium' ? 'warning' : 'success'
                                  }
                                  sx={{ height: 20, fontSize: '0.65rem', textTransform: 'capitalize' }}
                                />
                                <Box
                                  className="action-btns"
                                  sx={{
                                    display: 'flex',
                                    gap: 0.5,
                                    opacity: 0,
                                    transition: 'opacity 0.2s'
                                  }}
                                >
                                  <Tooltip title="Mark as resolved">
                                    <IconButton
                                      size="small"
                                      color="success"
                                      onClick={() => handleToggleParkingLotStatus(item)}
                                    >
                                      <CheckCircle sx={{ fontSize: 14 }} />
                                    </IconButton>
                                  </Tooltip>
                                  <Tooltip title="Delete">
                                    <IconButton
                                      size="small"
                                      onClick={() => handleDeleteParkingLotItem(item.id)}
                                    >
                                      <Close sx={{ fontSize: 14 }} />
                                    </IconButton>
                                  </Tooltip>
                                </Box>
                              </Box>
                            );
                          })
                        )}
                      </Stack>
                    )}
                  </Box>
                </CardContent>
              </Card>
            </Collapse>
          )}
        </Box>
      )}

      {/* Menu */}
      <Menu
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={handleMenuClose}
        slotProps={{
          transition: { onExited: handleMenuClosed }
        }}
      >
        <MenuItem onClick={() => { copyNoteToClipboard(selectedNote); handleMenuClose(); }}>
          <ContentCopy fontSize="small" sx={{ mr: 1 }} />
          Copy to Clipboard
        </MenuItem>
        <MenuItem onClick={handleEdit}>
          <Edit fontSize="small" sx={{ mr: 1 }} />
          Edit
        </MenuItem>
        <MenuItem onClick={handleDeleteClick} disabled={!selectedNote?.isSaved} sx={{ color: 'error.main' }}>
          <Delete fontSize="small" sx={{ mr: 1 }} />
          Delete
        </MenuItem>
      </Menu>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Warning sx={{ color: 'warning.main' }} />
          Delete Daily Note?
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            This will delete the Key Highlights and Challenges of this day. The notes of its sessions are kept. This action cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialogOpen(false)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={handleDelete} disabled={isDeleting} startIcon={<Delete />}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      {/* Regenerate AI Summary Confirmation Dialog */}
      <Dialog
        open={regenerateDialogOpen}
        onClose={() => setRegenerateDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Warning sx={{ color: 'warning.main' }} />
          Regenerate Summary?
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            This will replace the existing Key Highlights and Challenges with new AI-generated content. This action cannot be undone.
          </Typography>
          {smartPulseInfo && smartPulseInfo.limit !== -1 && (
            <Typography
              variant="caption"
              sx={{
                color: "text.secondary",
                display: 'block',
                mt: 1.5
              }}>
              SmartPulse usage: {smartPulseInfo.used}/{smartPulseInfo.limit} today ({smartPulseInfo.remaining} remaining)
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRegenerateDialogOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={handleSummarizeWithAI}
            startIcon={<AutoAwesome />}
          >
            Regenerate
          </Button>
        </DialogActions>
      </Dialog>

      {/* Training Report Download Dialog */}
      <Dialog
        open={reportDialogOpen}
        onClose={() => setReportDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Download sx={{ color: 'primary.main' }} />
          Download Training Report
        </DialogTitle>
        <DialogContent>
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              mb: 2
            }}>
            Generate a complete executive training report aggregating all daily notes, attendance, and parking lot data.
          </Typography>
          <FormControl fullWidth size="small">
            <InputLabel>Report Language</InputLabel>
            <Select
              value={reportLanguage}
              label="Report Language"
              onChange={(e) => { setReportLanguage(e.target.value); setReportData(null); }}
            >
              <MenuItem value="en">English</MenuItem>
              <MenuItem value="fr">French</MenuItem>
              <MenuItem value="es">Spanish</MenuItem>
              <MenuItem value="pt">Portuguese</MenuItem>
              <MenuItem value="de">German</MenuItem>
            </Select>
          </FormControl>
          {reportData?.summaryNotice && (
            <Alert severity="warning" sx={{ mt: 2 }}>{reportData.summaryNotice}</Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReportDialogOpen(false)}>Cancel</Button>
          {!reportData && (
            <Button
              variant="contained"
              onClick={handleGenerateReport}
              disabled={reportLoading}
              startIcon={reportLoading ? <CircularProgress size={16} /> : <Download />}
            >
              {reportLoading ? 'Preparing...' : 'Generate'}
            </Button>
          )}
          {reportData && (
            <ReportDownloadButton data={reportData} language={reportLanguage} />
          )}
        </DialogActions>
      </Dialog>
    </Paper>
  );
};

export default DailyNotes;