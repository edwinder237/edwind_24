import React, { useState, useMemo, useCallback } from 'react';
import {
  Grid,
  Typography,
  Box,
  Chip,
  Stack,
  Avatar,
  Button,
  IconButton,
  Paper,
  Divider,
  Alert,
  MenuItem,
  TextField,
  CircularProgress,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  FormControl,
  Select,
  InputLabel,
  Tooltip,
  Snackbar
} from '@mui/material';
import { selectAllParticipants } from 'store/entities/participantsSlice';
import { selectAllEvents } from 'store/entities/eventsSlice';
import {
  Groups,
  Analytics,
  Today,
  AccessTime,
  ChevronLeft,
  ChevronRight,
  ContentCopy
} from '@mui/icons-material';
import { useDispatch, useSelector } from 'store';
import { openSnackbar } from 'store/reducers/snackbar';
import useAgendaClock from 'hooks/useAgendaClock';
import useProjectId from 'hooks/useProjectId';
import { laterDay } from 'utils/agendaClock';
import { refusalText } from 'utils/refusalText';
import NotLoaded from 'components/NotLoaded';
import DailyNotes from './DailyNotes';
import LearningObjectives from './LearningObjectives';
import { derivedSelectors } from 'store/selectors';
import { attendanceOf, NO_ATTENDANCE_YET } from 'utils/attendanceRate';
import {
  TAB_ASKS_AFTER, useGetNeedsAnalysisQuery, useGetProjectAgendaQuery, useGetProjectParticipantsQuery, useUpdateNeedsAnalysisMutation
} from 'store/api/projectApi';

const getStatusColor = (status) => {
  switch (status) {
    case 'present':
      return 'success';
    case 'late':
      return 'warning';
    case 'absent':
      return 'error';
    case 'scheduled':
    default:
      return 'info';
  }
};

const getStatusLabel = (status) => {
  switch (status) {
    case 'present':
      return 'Present';
    case 'late':
      return 'Late';
    case 'absent':
      return 'Absent';
    case 'scheduled':
    default:
      return 'Scheduled';
  }
};

const SECTION_TABS = [
  { key: 'needs-analysis', label: 'Needs Analysis' },
  { key: 'daily-attendance', label: 'Daily Attendance' },
  { key: 'training-journal', label: 'Training Journal' },
  { key: 'course-completion', label: 'Course Completion' },
  { key: 'resources', label: 'Resources & Analytics' }
];

const ModernOverviewTab = () => {
  const dispatch = useDispatch();
  const participants = useSelector(selectAllParticipants);
  const hasParticipants = participants && participants.length > 0;
  const allEvents = useSelector(selectAllEvents);
  const project = useSelector(derivedSelectors.dashboard.selectProjectInfo);
  const attendanceSummary = useSelector(derivedSelectors.attendance.selectAttendanceSummary);
  const projectProgress = useSelector(derivedSelectors.dashboard.selectProjectProgress);
  const resourceUtilization = useSelector(derivedSelectors.dashboard.selectResourceUtilization);

  // Needs Analysis data
  const projectId = useProjectId();
  const { currentData: needsAnalysis, isError: naFailed, refetch: askNeedsAnalysis } = useGetNeedsAnalysisQuery(projectId, { skip: !projectId, refetchOnMountOrArgChange: TAB_ASKS_AFTER });
  // The attendance and the sessions below are counted from these two answers
  useGetProjectAgendaQuery(projectId, { skip: !projectId, refetchOnMountOrArgChange: TAB_ASKS_AFTER });
  useGetProjectParticipantsQuery(projectId, { skip: !projectId, refetchOnMountOrArgChange: TAB_ASKS_AFTER });
  const [sendNeedsAnalysis] = useUpdateNeedsAnalysisMutation();
  /** Answers true when saved. After a refusal the reason is on the screen, and the field stays open with what was typed */
  const updateNeedsAnalysis = useCallback(async (changes) => {
    try {
      await sendNeedsAnalysis(changes).unwrap();
      return true;
    } catch (error) {
      dispatch(openSnackbar({
        open: true,
        message: refusalText(error, 'Failed to update the needs analysis'),
        variant: 'alert',
        alert: { color: 'error' }
      }));
      return false;
    }
  }, [sendNeedsAnalysis, dispatch]);

  // Needs Analysis editing state
  const [editingField, setEditingField] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [editingMetricIndex, setEditingMetricIndex] = useState(null);
  const [editingCauseIndex, setEditingCauseIndex] = useState(null);

  const handleStartEdit = useCallback((field, currentValue) => {
    setEditingField(field);
    setEditValue(currentValue || '');
  }, []);

  const handleSaveField = useCallback(async (field) => {
    if (!projectId) return;
    if (!(await updateNeedsAnalysis({ projectId, [field]: editValue }))) return;
    setEditingField(null);
    setEditValue('');
  }, [projectId, editValue, updateNeedsAnalysis]);

  const handleCancelEdit = useCallback(() => {
    setEditingField(null);
    setEditValue('');
    setEditingCauseIndex(null);
    setEditingMetricIndex(null);
  }, []);

  const handleAddRootCause = useCallback(async () => {
    if (!projectId) return;
    const current = needsAnalysis?.rootCauses || [];
    if (!(await updateNeedsAnalysis({ projectId, rootCauses: [...current, ''] }))) return;
    setEditingCauseIndex(current.length);
    setEditValue('');
  }, [projectId, needsAnalysis, updateNeedsAnalysis]);

  const handleSaveRootCause = useCallback(async (index) => {
    if (!projectId) return;
    const current = [...(needsAnalysis?.rootCauses || [])];
    current[index] = editValue;
    if (!(await updateNeedsAnalysis({ projectId, rootCauses: current }))) return;
    setEditingCauseIndex(null);
    setEditValue('');
  }, [projectId, needsAnalysis, editValue, updateNeedsAnalysis]);

  const handleRemoveRootCause = useCallback(async (index) => {
    if (!projectId) return;
    const current = [...(needsAnalysis?.rootCauses || [])];
    current.splice(index, 1);
    await updateNeedsAnalysis({ projectId, rootCauses: current });
  }, [projectId, needsAnalysis, updateNeedsAnalysis]);

  const handleAddMetric = useCallback(async () => {
    if (!projectId) return;
    const current = needsAnalysis?.successMetrics || [];
    const newMetric = { label: '', value: '', description: '' };
    if (!(await updateNeedsAnalysis({ projectId, successMetrics: [...current, newMetric] }))) return;
    setEditingMetricIndex(current.length);
  }, [projectId, needsAnalysis, updateNeedsAnalysis]);

  const handleSaveMetric = useCallback(async (index, metric) => {
    if (!projectId) return;
    const current = [...(needsAnalysis?.successMetrics || [])];
    current[index] = metric;
    if (!(await updateNeedsAnalysis({ projectId, successMetrics: current }))) return;
    setEditingMetricIndex(null);
  }, [projectId, needsAnalysis, updateNeedsAnalysis]);

  const handleRemoveMetric = useCallback(async (index) => {
    if (!projectId) return;
    const current = [...(needsAnalysis?.successMetrics || [])];
    current.splice(index, 1);
    await updateNeedsAnalysis({ projectId, successMetrics: current });
  }, [projectId, needsAnalysis, updateNeedsAnalysis]);

  const [activeSection, setActiveSection] = useState('needs-analysis');
  const [selectedCourse, setSelectedCourse] = useState('all');
  const [copySnackbarOpen, setCopySnackbarOpen] = useState(false);
  // The day on the screen, on the project's clock, such as "2027-01-04"
  const clock = useAgendaClock();
  const today = clock.dayOf(new Date());
  const [selectedDay, setSelectedDay] = useState(today);
  const isToday = selectedDay === today;
  const dayTitle = clock.print(clock.momentOf(selectedDay), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  const handlePreviousDay = () => setSelectedDay((day) => laterDay(day, -1));
  const handleNextDay = () => setSelectedDay((day) => laterDay(day, 1));
  const handleGoToToday = () => setSelectedDay(today);

  const todaysAttendanceData = useMemo(() => {
    const dayEvents = allEvents.filter(event => clock.dayOf(event.start) === selectedDay);
    const timeText = (moment) => clock.print(moment, { hour: '2-digit', minute: '2-digit' }, []);

    const attendanceRecords = [];
    dayEvents.forEach(event => {
      const timeStr = timeText(event.start) + (event.end ? ' - ' + timeText(event.end) : '');

      const instructorName = event.event_instructors?.[0]?.instructor
        ? `${event.event_instructors[0].instructor.firstName || ''} ${event.event_instructors[0].instructor.lastName || ''}`.trim()
        : 'No Instructor';

      if (event.event_attendees?.length > 0) {
        event.event_attendees.forEach(attendee => {
          const participant = attendee.enrollee?.participant;
          if (participant) {
            attendanceRecords.push({
              id: `${event.id}-${attendee.id}`,
              employeeName: `${participant.firstName || ''} ${participant.lastName || ''}`.trim() || 'Unknown',
              sessionTitle: event.title || event.course?.title || 'Untitled Session',
              sessionTime: timeStr,
              status: attendee.attendance_status || 'scheduled',
              instructor: instructorName,
              eventId: event.id
            });
          }
        });
      }
    });

    return attendanceRecords;
  }, [allEvents, selectedDay, clock]);

  const uniqueCourses = useMemo(() => {
    const courses = [...new Set(todaysAttendanceData.map(item => item.sessionTitle))];
    return courses.sort();
  }, [todaysAttendanceData]);

  const filteredAttendance = useMemo(() => {
    if (selectedCourse === 'all') return todaysAttendanceData;
    return todaysAttendanceData.filter(item => item.sessionTitle === selectedCourse);
  }, [selectedCourse, todaysAttendanceData]);

  const attendanceRate = useMemo(() => {
    if (filteredAttendance.length === 0) return null;
    const count = (status) => filteredAttendance.filter(a => a.status === status).length;
    return attendanceOf({ present: count('present'), late: count('late'), absent: count('absent') }).rate;
  }, [filteredAttendance]);

  const handleCopyAttendanceReport = () => {
    if (filteredAttendance.length === 0) return;

    let reportText = `DAILY ATTENDANCE REPORT\n`;
    reportText += `Date: ${dayTitle}\n`;
    if (selectedCourse !== 'all') {
      reportText += `Course: ${selectedCourse}\n`;
    }
    reportText += `\n`;

    const sessionGroups = {};
    filteredAttendance.forEach(row => {
      if (!sessionGroups[row.sessionTitle]) {
        sessionGroups[row.sessionTitle] = {
          time: row.sessionTime,
          instructor: row.instructor,
          attendees: []
        };
      }
      sessionGroups[row.sessionTitle].attendees.push({
        name: row.employeeName,
        status: row.status
      });
    });

    Object.entries(sessionGroups).forEach(([sessionTitle, session]) => {
      reportText += `SESSION: ${sessionTitle}\n`;
      reportText += `Time: ${session.time}\n`;
      reportText += `Instructor: ${session.instructor}\n`;
      reportText += `Attendees:\n`;
      session.attendees.forEach(attendee => {
        const statusLabel = getStatusLabel(attendee.status);
        reportText += `  - ${attendee.name}: ${statusLabel}\n`;
      });
      reportText += `\n`;
    });

    const presentCount = filteredAttendance.filter(a => a.status === 'present').length;
    const lateCount = filteredAttendance.filter(a => a.status === 'late').length;
    const absentCount = filteredAttendance.filter(a => a.status === 'absent').length;
    const scheduledCount = filteredAttendance.filter(a => a.status === 'scheduled').length;

    reportText += `SUMMARY\n`;
    reportText += `Present: ${presentCount}\n`;
    reportText += `Late: ${lateCount}\n`;
    reportText += `Absent: ${absentCount}\n`;
    reportText += `Scheduled: ${scheduledCount}\n`;
    reportText += `Total: ${filteredAttendance.length}\n`;
    if (attendanceRate !== null) {
      reportText += `Attendance Rate: ${attendanceRate}%\n`;
    }

    navigator.clipboard.writeText(reportText).then(() => {
      setCopySnackbarOpen(true);
    }).catch(err => {
      console.error('Failed to copy attendance report:', err);
    });
  };

  const handleOpenParticipantDrawer = () => {
    const participantButton = document.querySelector('[aria-label="participants management"]');
    if (participantButton) {
      participantButton.click();
    }
  };

  // --- Section Content Renderers ---

  const renderNeedsAnalysis = () => {
    // Causes and metrics are saved as whole lists: what wasn't read can't be changed. A project without one answers null
    if (needsAnalysis === undefined) {
      return naFailed ? <NotLoaded what="The needs analysis" onRetry={askNeedsAnalysis} /> : (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress size={32} />
        </Box>
      );
    }

    const rootCauses = needsAnalysis?.rootCauses || [];
    const successMetrics = needsAnalysis?.successMetrics || [];

    return (
      <Box>
        <Box sx={{ mb: 2 }}>
          <Typography variant="h5" gutterBottom sx={{
            fontWeight: "bold"
          }}>
            Needs Analysis
          </Typography>
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            Define the problem this training or consultation is designed to address
          </Typography>
        </Box>

        <Paper sx={{ p: 3, bgcolor: 'background.paper' }}>
          <Stack spacing={3}>
            {/* Problem Statement */}
            <Box>
              <Typography
                variant="subtitle2"
                sx={{
                  color: "text.secondary",
                  mb: 0.5
                }}>
                Problem Statement
              </Typography>
              {editingField === 'problemStatement' ? (
                <Stack spacing={1}>
                  <TextField
                    fullWidth
                    multiline
                    minRows={2}
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    autoFocus
                    size="small"
                    placeholder="Describe the core problem or challenge..."
                  />
                  <Stack direction="row" spacing={1}>
                    <Button size="small" variant="contained" onClick={() => handleSaveField('problemStatement')}>Save</Button>
                    <Button size="small" onClick={handleCancelEdit}>Cancel</Button>
                  </Stack>
                </Stack>
              ) : (
                <Typography
                  variant="body1"
                  onClick={() => handleStartEdit('problemStatement', needsAnalysis?.problemStatement)}
                  sx={{
                    cursor: 'pointer',
                    p: 1,
                    borderRadius: 1,
                    '&:hover': { bgcolor: 'action.hover' },
                    color: needsAnalysis?.problemStatement ? 'text.primary' : 'text.disabled',
                    fontStyle: needsAnalysis?.problemStatement ? 'normal' : 'italic'
                  }}
                >
                  {needsAnalysis?.problemStatement || 'Click to add problem statement...'}
                </Typography>
              )}
            </Box>

            <Divider />

            {/* Root Causes */}
            <Box>
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  alignItems: "center",
                  mb: 1
                }}>
                <Typography variant="subtitle2" sx={{
                  color: "text.secondary"
                }}>
                  Identified Root Causes
                </Typography>
                <Button size="small" onClick={handleAddRootCause}>Add Cause</Button>
              </Stack>
              {rootCauses.length === 0 ? (
                <Typography
                  variant="body2"
                  sx={{ color: 'text.disabled', fontStyle: 'italic', p: 1 }}
                >
                  No root causes identified yet. Click "Add Cause" to begin.
                </Typography>
              ) : (
                <Stack spacing={1}>
                  {rootCauses.map((cause, index) => (
                    <Box key={index}>
                      {editingCauseIndex === index ? (
                        <Stack spacing={1}>
                          <TextField
                            fullWidth
                            size="small"
                            value={editValue}
                            onChange={(e) => setEditValue(e.target.value)}
                            autoFocus
                            placeholder="Describe root cause..."
                          />
                          <Stack direction="row" spacing={1}>
                            <Button size="small" variant="contained" onClick={() => handleSaveRootCause(index)}>Save</Button>
                            <Button size="small" onClick={handleCancelEdit}>Cancel</Button>
                            <Button size="small" color="error" onClick={() => handleRemoveRootCause(index)}>Remove</Button>
                          </Stack>
                        </Stack>
                      ) : (
                        <Typography
                          variant="body2"
                          onClick={() => { setEditingCauseIndex(index); setEditValue(cause); }}
                          sx={{
                            cursor: 'pointer',
                            p: 1,
                            borderRadius: 1,
                            '&:hover': { bgcolor: 'action.hover' },
                            color: cause ? 'text.primary' : 'text.disabled',
                            fontStyle: cause ? 'normal' : 'italic'
                          }}
                        >
                          {index + 1}. {cause || 'Click to edit...'}
                        </Typography>
                      )}
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>

            <Divider />

            {/* Desired Outcome */}
            <Box>
              <Typography
                variant="subtitle2"
                sx={{
                  color: "text.secondary",
                  mb: 0.5
                }}>
                Desired Outcome
              </Typography>
              {editingField === 'desiredOutcome' ? (
                <Stack spacing={1}>
                  <TextField
                    fullWidth
                    multiline
                    minRows={2}
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    autoFocus
                    size="small"
                    placeholder="Describe the desired outcome..."
                  />
                  <Stack direction="row" spacing={1}>
                    <Button size="small" variant="contained" onClick={() => handleSaveField('desiredOutcome')}>Save</Button>
                    <Button size="small" onClick={handleCancelEdit}>Cancel</Button>
                  </Stack>
                </Stack>
              ) : (
                <Typography
                  variant="body1"
                  onClick={() => handleStartEdit('desiredOutcome', needsAnalysis?.desiredOutcome)}
                  sx={{
                    cursor: 'pointer',
                    p: 1,
                    borderRadius: 1,
                    '&:hover': { bgcolor: 'action.hover' },
                    color: needsAnalysis?.desiredOutcome ? 'text.primary' : 'text.disabled',
                    fontStyle: needsAnalysis?.desiredOutcome ? 'normal' : 'italic'
                  }}
                >
                  {needsAnalysis?.desiredOutcome || 'Click to add desired outcome...'}
                </Typography>
              )}
            </Box>

            <Divider />

            {/* Success Metrics */}
            <Box>
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  alignItems: "center",
                  mb: 1
                }}>
                <Typography variant="subtitle2" sx={{
                  color: "text.secondary"
                }}>
                  Success Metrics
                </Typography>
                <Button size="small" onClick={handleAddMetric}>Add Metric</Button>
              </Stack>
              {successMetrics.length === 0 ? (
                <Typography
                  variant="body2"
                  sx={{ color: 'text.disabled', fontStyle: 'italic', p: 1 }}
                >
                  No success metrics defined yet. Click "Add Metric" to begin.
                </Typography>
              ) : (
                <Grid container spacing={2}>
                  {successMetrics.map((metric, index) => (
                    <Grid
                      key={index}
                      size={{
                        xs: 12,
                        sm: 6,
                        md: 3
                      }}>
                      {editingMetricIndex === index ? (
                        <Box sx={{ p: 2, border: '1px solid', borderColor: 'primary.main', borderRadius: 1 }}>
                          <Stack spacing={1.5}>
                            <TextField
                              size="small"
                              label="Label"
                              defaultValue={metric.label}
                              inputRef={(el) => { if (el) el.dataset.field = 'label'; }}
                              id={`metric-label-${index}`}
                            />
                            <TextField
                              size="small"
                              label="Value"
                              defaultValue={metric.value}
                              id={`metric-value-${index}`}
                            />
                            <TextField
                              size="small"
                              label="Description"
                              defaultValue={metric.description}
                              id={`metric-desc-${index}`}
                            />
                            <Stack direction="row" spacing={1}>
                              <Button
                                size="small"
                                variant="contained"
                                onClick={() => {
                                  const label = document.getElementById(`metric-label-${index}`)?.value || '';
                                  const value = document.getElementById(`metric-value-${index}`)?.value || '';
                                  const description = document.getElementById(`metric-desc-${index}`)?.value || '';
                                  handleSaveMetric(index, { label, value, description });
                                }}
                              >
                                Save
                              </Button>
                              <Button size="small" onClick={() => setEditingMetricIndex(null)}>Cancel</Button>
                              <Button size="small" color="error" onClick={() => handleRemoveMetric(index)}>Remove</Button>
                            </Stack>
                          </Stack>
                        </Box>
                      ) : (
                        <Box
                          onClick={() => setEditingMetricIndex(index)}
                          sx={{
                            p: 2,
                            border: '1px solid',
                            borderColor: 'divider',
                            borderRadius: 1,
                            cursor: 'pointer',
                            '&:hover': { borderColor: 'primary.main' }
                          }}
                        >
                          <Typography variant="body2" sx={{
                            color: "text.secondary"
                          }}>
                            {metric.label || 'Untitled'}
                          </Typography>
                          <Typography variant="h6" sx={{
                            fontWeight: "bold"
                          }}>
                            {metric.value || '--'}
                          </Typography>
                          <Typography variant="caption" sx={{
                            color: "text.secondary"
                          }}>
                            {metric.description || 'No description'}
                          </Typography>
                        </Box>
                      )}
                    </Grid>
                  ))}
                </Grid>
              )}
            </Box>
          </Stack>
        </Paper>
      </Box>
    );
  };

  const renderDailyAttendance = () => (
    <Box>
      <Box sx={{ mb: 2 }}>
        <Typography variant="h5" gutterBottom sx={{
          fontWeight: "bold"
        }}>
          Daily Attendance
        </Typography>
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          Track participant attendance for each training session by day
        </Typography>
      </Box>

      {!hasParticipants ? (
        <Paper sx={{ p: 4, bgcolor: 'background.paper', textAlign: 'center' }}>
          <Typography variant="body1" sx={{
            color: "text.secondary"
          }}>
            Add participants to start tracking attendance.
          </Typography>
        </Paper>
      ) : (
        <Paper sx={{ p: 3, bgcolor: 'background.paper' }}>
          <Stack
            direction="row"
            sx={{
              alignItems: "center",
              justifyContent: "space-between",
              mb: 2,
              flexWrap: "wrap",
              gap: 2
            }}>
            <Stack direction="row" spacing={1} sx={{
              alignItems: "center"
            }}>
              <Avatar sx={{ bgcolor: 'success.main', width: 40, height: 40 }}>
                <Today />
              </Avatar>
              <Box>
                <Stack direction="row" spacing={1} sx={{
                  alignItems: "center"
                }}>
                  <Typography variant="h6" sx={{
                    fontWeight: "bold"
                  }}>
                    {isToday ? "Today's Attendance Report" : 'Attendance Report'}
                  </Typography>
                  {filteredAttendance.length > 0 && (
                    <Chip
                      label={attendanceRate === null ? NO_ATTENDANCE_YET : `${attendanceRate}% Attendance`}
                      size="small"
                      variant={attendanceRate === null ? 'outlined' : 'filled'}
                      color={attendanceRate === null ? 'default' : attendanceRate >= 80 ? 'success' : attendanceRate >= 50 ? 'warning' : 'error'}
                      sx={{ fontWeight: 600 }}
                    />
                  )}
                </Stack>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {dayTitle}
                </Typography>
              </Box>
            </Stack>

            <Stack direction="row" spacing={2} sx={{
              alignItems: "center"
            }}>
              <Stack direction="row" spacing={0.5} sx={{
                alignItems: "center"
              }}>
                <IconButton size="small" onClick={handlePreviousDay} sx={{ bgcolor: 'action.hover' }}>
                  <ChevronLeft />
                </IconButton>
                {!isToday && (
                  <Button size="small" variant="outlined" onClick={handleGoToToday} sx={{ minWidth: 'auto', px: 1.5 }}>
                    Today
                  </Button>
                )}
                <IconButton size="small" onClick={handleNextDay} sx={{ bgcolor: 'action.hover' }}>
                  <ChevronRight />
                </IconButton>
              </Stack>

              {todaysAttendanceData.length > 0 && (
                <FormControl size="small" sx={{ minWidth: 200 }}>
                  <InputLabel id="course-filter-label">Filter by Course</InputLabel>
                  <Select
                    labelId="course-filter-label"
                    value={selectedCourse}
                    label="Filter by Course"
                    onChange={(e) => setSelectedCourse(e.target.value)}
                  >
                    <MenuItem value="all">All Courses</MenuItem>
                    {uniqueCourses.map((course) => (
                      <MenuItem key={course} value={course}>{course}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}

              {todaysAttendanceData.length > 0 && (
                <Tooltip title="Copy attendance report to clipboard">
                  <IconButton
                    size="small"
                    onClick={handleCopyAttendanceReport}
                    sx={{
                      bgcolor: 'action.hover',
                      '&:hover': { bgcolor: 'action.selected' }
                    }}
                  >
                    <ContentCopy fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
            </Stack>
          </Stack>

          {todaysAttendanceData.length === 0 ? (
            <Box sx={{ textAlign: 'center', py: 6 }}>
              <Today sx={{ fontSize: 48, color: 'text.disabled', mb: 2 }} />
              <Typography variant="h6" gutterBottom sx={{
                color: "text.secondary"
              }}>
                No Sessions {isToday ? 'Today' : 'on This Day'}
              </Typography>
              <Typography variant="body2" sx={{
                color: "text.secondary"
              }}>
                There are no scheduled sessions for {isToday ? 'today' : 'this day'}. Check the agenda for upcoming sessions.
              </Typography>
            </Box>
          ) : (
            <>
              <TableContainer sx={{ maxHeight: 400 }}>
                <Table stickyHeader size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 600, bgcolor: 'background.paper' }}>Employee</TableCell>
                      <TableCell sx={{ fontWeight: 600, bgcolor: 'background.paper' }}>Session</TableCell>
                      <TableCell sx={{ fontWeight: 600, bgcolor: 'background.paper' }}>Time</TableCell>
                      <TableCell sx={{ fontWeight: 600, bgcolor: 'background.paper' }}>Instructor</TableCell>
                      <TableCell sx={{ fontWeight: 600, bgcolor: 'background.paper' }} align="center">Attendance</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filteredAttendance.map((row) => (
                      <TableRow
                        key={row.id}
                        sx={{
                          '&:hover': { bgcolor: 'action.hover' },
                          '&:last-child td, &:last-child th': { border: 0 }
                        }}
                      >
                        <TableCell>
                          <Typography variant="body2" sx={{
                            fontWeight: 500
                          }}>
                            {row.employeeName}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{row.sessionTitle}</Typography>
                        </TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.5} sx={{
                            alignItems: "center"
                          }}>
                            <AccessTime sx={{ fontSize: 14, color: 'text.secondary' }} />
                            <Typography variant="body2" sx={{
                              color: "text.secondary"
                            }}>
                              {row.sessionTime}
                            </Typography>
                          </Stack>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" sx={{
                            color: "text.secondary"
                          }}>
                            {row.instructor}
                          </Typography>
                        </TableCell>
                        <TableCell align="center">
                          <Chip
                            label={getStatusLabel(row.status)}
                            color={getStatusColor(row.status)}
                            size="small"
                            sx={{ minWidth: 80, fontWeight: 500 }}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>

              <Divider sx={{ my: 2 }} />
              <Stack direction="row" spacing={3} sx={{
                justifyContent: "flex-end"
              }}>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'success.main', fontWeight: 600 }}>
                    {filteredAttendance.filter(a => a.status === 'present').length}
                  </Box>
                  {' '}Present
                </Typography>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'warning.main', fontWeight: 600 }}>
                    {filteredAttendance.filter(a => a.status === 'late').length}
                  </Box>
                  {' '}Late
                </Typography>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'error.main', fontWeight: 600 }}>
                    {filteredAttendance.filter(a => a.status === 'absent').length}
                  </Box>
                  {' '}Absent
                </Typography>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'info.main', fontWeight: 600 }}>
                    {filteredAttendance.filter(a => a.status === 'scheduled').length}
                  </Box>
                  {' '}Scheduled
                </Typography>
              </Stack>
            </>
          )}
        </Paper>
      )}
    </Box>
  );

  const renderTrainingJournal = () => (
    <Box>
      <Box sx={{ mb: 2 }}>
        <Typography variant="h5" gutterBottom sx={{
          fontWeight: "bold"
        }}>
          Training Journal
        </Typography>
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          Daily session notes, highlights, and challenges captured by instructors
        </Typography>
      </Box>
      <DailyNotes project={project} />
    </Box>
  );

  const renderCourseCompletion = () => (
    <Box>
      <Box sx={{ mb: 2 }}>
        <Typography variant="h5" gutterBottom sx={{
          fontWeight: "bold"
        }}>
          Course Completion
        </Typography>
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          Track participant progress through required curriculum courses
        </Typography>
      </Box>
      <LearningObjectives project={project} />
    </Box>
  );

  const renderResources = () => (
    <Box>
      <Box sx={{ mb: 2 }}>
        <Typography variant="h5" gutterBottom sx={{
          fontWeight: "bold"
        }}>
          Resources & Analytics
        </Typography>
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          Instructor workload, venue usage, and participant group distribution
        </Typography>
      </Box>

      <Grid container spacing={3}>
        <Grid
          size={{
            xs: 12,
            md: 6
          }}>
          <Paper sx={{ p: 3, bgcolor: 'background.paper' }}>
            <Stack
              direction="row"
              spacing={1}
              sx={{
                alignItems: "center",
                mb: 3
              }}>
              <Avatar sx={{ bgcolor: 'primary.main', width: 40, height: 40 }}>
                <Groups />
              </Avatar>
              <Typography variant="h6" sx={{
                fontWeight: "bold"
              }}>
                Resource Utilization
              </Typography>
            </Stack>

            <Grid container spacing={3}>
              <Grid
                size={{
                  xs: 12,
                  md: 6
                }}>
                <Box>
                  <Typography
                    variant="h4"
                    sx={{
                      color: "primary.main",
                      fontWeight: "bold"
                    }}>
                    {resourceUtilization?.instructors?.length || 0}
                  </Typography>
                  <Typography variant="body2" sx={{
                    color: "text.secondary"
                  }}>
                    Active Instructors
                  </Typography>
                  <Typography variant="caption" sx={{
                    color: "text.secondary"
                  }}>
                    {resourceUtilization?.instructors?.reduce((sum, i) => sum + (i.totalEvents || 0), 0) || 0} total sessions
                  </Typography>
                </Box>
              </Grid>
              <Grid
                size={{
                  xs: 12,
                  md: 6
                }}>
                <Box>
                  <Typography
                    variant="h4"
                    sx={{
                      color: "secondary.main",
                      fontWeight: "bold"
                    }}>
                    {resourceUtilization?.venues?.length || 0}
                  </Typography>
                  <Typography variant="body2" sx={{
                    color: "text.secondary"
                  }}>
                    Training Venues
                  </Typography>
                  <Typography variant="caption" sx={{
                    color: "text.secondary"
                  }}>
                    {resourceUtilization?.venues?.reduce((sum, v) => sum + (v.totalBookings || 0), 0) || 0} total bookings
                  </Typography>
                </Box>
              </Grid>
            </Grid>

            {resourceUtilization?.recommendations && resourceUtilization.recommendations.length > 0 && (
              <>
                <Divider sx={{ my: 2 }} />
                <Stack spacing={1}>
                  <Typography variant="subtitle2" sx={{
                    color: "text.secondary"
                  }}>
                    Recommendations
                  </Typography>
                  {resourceUtilization.recommendations.slice(0, 2).map((rec, index) => (
                    <Alert key={index} severity="info" variant="outlined" sx={{ py: 0.5 }}>
                      <Typography variant="caption">{rec.message}</Typography>
                    </Alert>
                  ))}
                </Stack>
              </>
            )}
          </Paper>
        </Grid>

        <Grid
          size={{
            xs: 12,
            md: 6
          }}>
          <Paper sx={{ p: 3, bgcolor: 'background.paper' }}>
            <Stack
              direction="row"
              spacing={1}
              sx={{
                alignItems: "center",
                mb: 3
              }}>
              <Avatar sx={{ bgcolor: 'info.main', width: 40, height: 40 }}>
                <Analytics />
              </Avatar>
              <Typography variant="h6" sx={{
                fontWeight: "bold"
              }}>
                Group Size Distribution
              </Typography>
            </Stack>

            <Stack spacing={2}>
              <Box sx={{
                p: 2,
                bgcolor: 'success.lighter',
                borderRadius: 2,
                border: '1px solid',
                borderColor: 'success.light'
              }}>
                <Stack
                  direction="row"
                  sx={{
                    justifyContent: "space-between",
                    alignItems: "center"
                  }}>
                  <Box>
                    <Typography variant="body2" sx={{
                      fontWeight: 600
                    }}>Small Groups</Typography>
                    <Typography variant="caption" sx={{
                      color: "text.secondary"
                    }}>1-5 participants</Typography>
                  </Box>
                  <Chip
                    label={resourceUtilization?.groupDistribution?.small || 0}
                    color="success"
                    sx={{ fontWeight: 'bold' }}
                  />
                </Stack>
              </Box>

              <Box sx={{
                p: 2,
                bgcolor: 'warning.lighter',
                borderRadius: 2,
                border: '1px solid',
                borderColor: 'warning.light'
              }}>
                <Stack
                  direction="row"
                  sx={{
                    justifyContent: "space-between",
                    alignItems: "center"
                  }}>
                  <Box>
                    <Typography variant="body2" sx={{
                      fontWeight: 600
                    }}>Medium Groups</Typography>
                    <Typography variant="caption" sx={{
                      color: "text.secondary"
                    }}>6-15 participants</Typography>
                  </Box>
                  <Chip
                    label={resourceUtilization?.groupDistribution?.medium || 0}
                    color="warning"
                    sx={{ fontWeight: 'bold' }}
                  />
                </Stack>
              </Box>

              <Box sx={{
                p: 2,
                bgcolor: 'error.lighter',
                borderRadius: 2,
                border: '1px solid',
                borderColor: 'error.light'
              }}>
                <Stack
                  direction="row"
                  sx={{
                    justifyContent: "space-between",
                    alignItems: "center"
                  }}>
                  <Box>
                    <Typography variant="body2" sx={{
                      fontWeight: 600
                    }}>Large Groups</Typography>
                    <Typography variant="caption" sx={{
                      color: "text.secondary"
                    }}>16+ participants</Typography>
                  </Box>
                  <Chip
                    label={resourceUtilization?.groupDistribution?.large || 0}
                    color="error"
                    sx={{ fontWeight: 'bold' }}
                  />
                </Stack>
              </Box>
            </Stack>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );

  const renderActiveSection = () => {
    switch (activeSection) {
      case 'needs-analysis':
        return renderNeedsAnalysis();
      case 'daily-attendance':
        return renderDailyAttendance();
      case 'training-journal':
        return renderTrainingJournal();
      case 'course-completion':
        return renderCourseCompletion();
      case 'resources':
        return renderResources();
      default:
        return renderNeedsAnalysis();
    }
  };

  return (
    <Box sx={{ p: 3 }}>
      {/* No participants alert */}
      {!hasParticipants && (
        <Alert
          severity="info"
          sx={{
            mb: 3,
            alignItems: 'center',
            '& .MuiAlert-message': { width: '100%' }
          }}
          action={
            <Button
              color="inherit"
              size="small"
              variant="outlined"
              onClick={handleOpenParticipantDrawer}
              sx={{
                whiteSpace: 'nowrap',
                borderColor: 'currentColor',
                '&:hover': {
                  borderColor: 'currentColor',
                  bgcolor: 'rgba(255, 255, 255, 0.1)'
                }
              }}
            >
              Add Participants Now
            </Button>
          }
        >
          <Typography variant="body1" sx={{
            fontWeight: "500"
          }}>
            Get Started: Your project needs participants!
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            Add team members to begin tracking progress, scheduling sessions, and managing your training project effectively.
          </Typography>
        </Alert>
      )}

      {/* Project Metrics - Compact summary strip */}
      {hasParticipants && (
        <Paper
          variant="outlined"
          sx={{
            mb: 3,
            px: 3,
            py: 1.5,
            bgcolor: 'background.paper',
            borderColor: 'divider'
          }}
        >
          <Stack
            direction="row"
            divider={<Divider orientation="vertical" flexItem />}
            spacing={2}
            useFlexGap
            sx={{
              flexWrap: { xs: 'wrap', sm: 'nowrap' },
              alignItems: "center",
              justifyContent: "space-between"
            }}>
            <Stack direction="row" spacing={3} useFlexGap sx={{
              flexWrap: { xs: 'wrap', sm: 'nowrap' },
              columnGap: { xs: 2, sm: 3 },
              rowGap: { xs: 0.5, sm: 3 },
              alignItems: "center"
            }}>
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: 0.5
                }}>
                Attendance
              </Typography>
              <Stack direction="row" spacing={2}>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'success.main', fontWeight: 700 }}>{attendanceSummary?.overallStats?.present || 0}</Box>
                  {' '}Present
                </Typography>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'warning.main', fontWeight: 700 }}>{attendanceSummary?.overallStats?.late || 0}</Box>
                  {' '}Late
                </Typography>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'error.main', fontWeight: 700 }}>{attendanceSummary?.overallStats?.absent || 0}</Box>
                  {' '}Absent
                </Typography>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'info.main', fontWeight: 700 }}>{attendanceSummary?.overallStats?.scheduled || 0}</Box>
                  {' '}Scheduled
                </Typography>
              </Stack>
            </Stack>

            <Stack direction="row" spacing={3} useFlexGap sx={{
              flexWrap: { xs: 'wrap', sm: 'nowrap' },
              columnGap: { xs: 2, sm: 3 },
              rowGap: { xs: 0.5, sm: 3 },
              alignItems: "center"
            }}>
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: 0.5
                }}>
                Courses
              </Typography>
              <Stack direction="row" spacing={2}>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'info.main', fontWeight: 700 }}>{projectProgress?.overview?.totalEvents || 0}</Box>
                  {' '}Scheduled
                </Typography>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'success.main', fontWeight: 700 }}>{projectProgress?.overview?.completedEvents || 0}</Box>
                  {' '}Completed
                </Typography>
                <Typography variant="body2">
                  <Box component="span" sx={{ color: 'primary.main', fontWeight: 700 }}>{projectProgress?.overview?.overallProgress || 0}%</Box>
                  {' '}Rate
                </Typography>
              </Stack>
            </Stack>
          </Stack>
        </Paper>
      )}

      {/* Vertical Tabs + Content Layout */}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0} sx={{ minHeight: 500 }}>
        {/* Vertical Navigation */}
        <Box
          sx={{
            width: { xs: '100%', sm: 200 },
            minWidth: { sm: 200 },
            mb: { xs: 3, sm: 0 },
            borderRight: { sm: '1px solid' },
            borderColor: { sm: 'divider' },
            pr: 0
          }}
        >
          <Stack spacing={0.5} sx={{ position: 'sticky', top: 16 }}>
            {SECTION_TABS.map((tab) => (
              <Box
                key={tab.key}
                onClick={() => setActiveSection(tab.key)}
                sx={{
                  px: 2,
                  py: 1.5,
                  cursor: 'pointer',
                  borderRadius: '8px 0 0 8px',
                  borderRight: activeSection === tab.key ? '3px solid' : '3px solid transparent',
                  borderRightColor: activeSection === tab.key ? 'primary.main' : 'transparent',
                  bgcolor: activeSection === tab.key ? 'action.selected' : 'transparent',
                  '&:hover': {
                    bgcolor: activeSection === tab.key ? 'action.selected' : 'action.hover'
                  },
                  transition: 'all 0.15s ease'
                }}
              >
                <Typography
                  variant="body2"
                  sx={{ color: activeSection === tab.key ? 'primary.main' : 'text.secondary',
                    fontWeight: activeSection === tab.key ? 600 : 400
                  }}
                >
                  {tab.label}
                </Typography>
              </Box>
            ))}
          </Stack>
        </Box>

        {/* Content Area */}
        <Box sx={{ flex: 1, pl: { xs: 0, sm: 3 } }}>
          {renderActiveSection()}
        </Box>
      </Stack>

      {/* Copy success snackbar */}
      <Snackbar
        open={copySnackbarOpen}
        autoHideDuration={3000}
        onClose={() => setCopySnackbarOpen(false)}
        message="Attendance report copied to clipboard"
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </Box>
  );
};

export default ModernOverviewTab;
