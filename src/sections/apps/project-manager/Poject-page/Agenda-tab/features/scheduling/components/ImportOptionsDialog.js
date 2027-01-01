import React, { useState, useEffect } from 'react';
import {
  Dialog,
  Button,
  Box,
  Typography,
  FormControl,
  FormLabel,
  FormGroup,
  FormControlLabel,
  Checkbox,
  Select,
  MenuItem,
  Chip,
  Stack,
  Divider,
  Alert,
  CircularProgress,
  Grid
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  FileDownload as ImportIcon,
  Groups as GroupsIcon,
  Schedule as ScheduleIcon,
  Assignment as RoleIcon,
  PlaylistPlay as TrainingPlanIcon
} from '@mui/icons-material';
import MainCard from 'components/MainCard';
import { PopupTransition } from 'components/@extended/Transitions';
import TimezoneSelect from 'components/TimezoneSelect';
import { clockName, projectZone } from 'utils/projectZone';
import { refusalText } from 'utils/refusalText';
import { readWorkingHours } from 'lib/projects/importSchedule';

const NOT_IMPORTED = 'The training plan could not be imported. Check the agenda, then try again.';
const NO_ANSWER = 'We lost track of this import. Check the agenda before you import again.';

const atTime = (minute) => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`;

/** "Sessions are planned from 9:00 to 17:00, Toronto time." The hours are read as the import reads them. */
const planningHours = (settings, timeZone) => {
  const { start, end } = readWorkingHours(settings);
  return `Sessions are planned from ${atTime(start)} to ${atTime(end)}, ${clockName(timeZone)}.`;
};

/**
 * ImportOptionsDialog component for configuring training plan import options
 * Features:
 * - Training plan selection from available plans
 * - Group selection (which groups to include)
 * - Project hours configuration (follow project hours or not)
 * - In which hours and time zone it plans; a project without a time zone gets one first
 * - Role-based assignment options
 * - The import's result, or the reason why there is none
 * - Validation and error handling
 */
const ImportOptionsDialog = ({ 
  open, 
  onClose, 
  onImport, 
  projectId,
  projectSettings,
  projectGroups = [], 
  availableRoles = [],
  availableTrainingPlans = [],
  loading = false 
}) => {
  const theme = useTheme();
  
  // Form state
  const [selectedTrainingPlan, setSelectedTrainingPlan] = useState('');
  const [selectedGroups, setSelectedGroups] = useState([]);
  const [followProjectHours, setFollowProjectHours] = useState(true);
  const [assignByRole, setAssignByRole] = useState(false);
  const [selectedRoles, setSelectedRoles] = useState([]);
  const [includeAllParticipants, setIncludeAllParticipants] = useState(false);
  const [preserveExistingEvents, setPreserveExistingEvents] = useState(true);
  // Chosen here, for a project without a time zone
  const [chosenZone, setChosenZone] = useState('');

  const savedZone = projectZone(projectSettings?.timezone);
  const timeZone = (savedZone.isMissing && chosenZone) || savedZone.timeZone;

  const [importInProgress, setImportInProgress] = useState(false);
  // Why there is no import: shown in the dialog, which stays open
  const [failure, setFailure] = useState(null);
  // An import that is done but left something out: { message, warnings }, shown until the person closes it
  const [outcome, setOutcome] = useState(null);

  // Reset form when dialog opens
  useEffect(() => {
    if (open) {
      setSelectedTrainingPlan('');
      setSelectedGroups([]);
      setFollowProjectHours(true);
      setAssignByRole(false);
      setSelectedRoles([]);
      setIncludeAllParticipants(false);
      setPreserveExistingEvents(true);
      setChosenZone('');
      setImportInProgress(false);
      setFailure(null);
      setOutcome(null);
    }
  }, [open]);

  // Handlers
  const handleGroupChange = (event) => {
    const value = event.target.value;
    setSelectedGroups(typeof value === 'string' ? value.split(',') : value);
  };

  const handleRoleChange = (event) => {
    const value = event.target.value;
    setSelectedRoles(typeof value === 'string' ? value.split(',') : value);
  };

  const handleSubmit = async () => {
    if (!selectedTrainingPlan) return;
    
    const importOptions = {
      projectId: parseInt(projectId),
      trainingPlanId: parseInt(selectedTrainingPlan),
      selectedGroups: includeAllParticipants ? [] : selectedGroups,
      includeAllParticipants,
      followProjectHours,
      assignByRole,
      selectedRoles: assignByRole ? selectedRoles : [],
      preserveExistingEvents,
      // Saved with the sessions, for a project without a time zone
      ...(savedZone.isMissing && { timezone: timeZone })
    };
    
    setImportInProgress(true);
    setFailure(null);
    try {
      // The answer comes when the import is done: everything is in the agenda then, or nothing
      const response = await fetch('/api/projects/import-agenda', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(importOptions)
      });
      const data = await response.json();

      if (response.ok) {
        onImport({ success: true, warnings: data.warnings, timezone: data.timezone });
        if (data.warningMessages?.length > 0) {
          setOutcome({ message: data.message, warnings: data.warningMessages });
        } else {
          onClose();
        }
      } else {
        // Shows the agenda and the time zone as they are now. 409: somebody else is at work on this project
        if (response.status >= 500 || response.status === 409) onImport({ success: false });
        // An import that stopped says so in a sentence of its own
        setFailure(data.status === 'failed' ? data.error : refusalText({ status: response.status, data }, NOT_IMPORTED));
      }
    } catch (error) {
      // No answer we can read: whether it is in the agenda isn't known here
      console.error('No answer to the import:', error);
      onImport({ success: false });
      setFailure(NO_ANSWER);
    } finally {
      setImportInProgress(false);
    }
  };

  const isValid = projectSettings && selectedTrainingPlan && (includeAllParticipants || selectedGroups.length > 0);

  return (
    <Dialog 
      open={open} 
      onClose={importInProgress ? undefined : onClose}
      maxWidth="sm"
      fullWidth
      sx={{ 
        '& .MuiDialog-paper': { 
          p: 0,
          borderRadius: 0 
        } 
      }}
      slots={{
        transition: PopupTransition
      }}
    >
      <MainCard
        title={
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <ImportIcon fontSize="small" />
            <Typography variant="h5">Import Training Plan Schedule</Typography>
          </Stack>
        }
        sx={{ 
          m: 0,
          borderRadius: 0,
          '& .MuiCardHeader-root': {
            borderBottom: `1px solid ${theme.palette.divider}`,
            pb: 2
          }
        }}
      >
        {outcome ? (
          <Stack spacing={2}>
            <Alert severity="warning">
              <Typography variant="body2">{outcome.message}</Typography>
              <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5, maxHeight: '50vh', overflowY: 'auto' }}>
                {outcome.warnings.map((warning, index) => (
                  <Typography key={index} component="li" variant="body2">{warning}</Typography>
                ))}
              </Box>
            </Alert>
            <Stack direction="row" sx={{
              justifyContent: "flex-end"
            }}>
              <Button onClick={onClose} variant="contained">Close</Button>
            </Stack>
          </Stack>
        ) : (
        <>
        <Typography
          variant="body2"
          sx={{
            color: "text.secondary",
            mb: 2
          }}>
          Configure how the training plan schedule should be imported to this project
        </Typography>
        
        <Grid container spacing={2}>
          {/* Training Plan Selection */}
          <Grid item xs={12}>
            <Box>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1.5
                }}>
                <TrainingPlanIcon color="primary" fontSize="small" />
                <Typography variant="subtitle2" sx={{
                  fontWeight: 600
                }}>
                  Select Training Plan
                </Typography>
              </Stack>
              
              <FormControl fullWidth>
                <FormLabel sx={{ mb: 0.5, fontSize: '0.875rem' }}>
                  Choose which training plan schedule to import
                </FormLabel>
                <Select
                  value={selectedTrainingPlan}
                  onChange={(e) => setSelectedTrainingPlan(e.target.value)}
                  displayEmpty
                >
                  <MenuItem value="">
                    <Typography sx={{
                      color: "text.secondary"
                    }}>Select a training plan...</Typography>
                  </MenuItem>
                  {availableTrainingPlans.map((plan) => (
                    <MenuItem key={plan.id} value={plan.id}>
                      <Box>
                        <Typography>{plan.title}</Typography>
                        <Typography variant="caption" sx={{
                          color: "text.secondary"
                        }}>
                          {plan.curriculumTitle} • {plan.totalItems} items • {plan.actualDays} days
                        </Typography>
                      </Box>
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Box>
          </Grid>

          <Grid item xs={12}>
            <Divider />
          </Grid>

          {/* Group Selection */}
          <Grid item xs={12}>
            <Box>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1.5
                }}>
                <GroupsIcon color="primary" fontSize="small" />
                <Typography variant="subtitle2" sx={{
                  fontWeight: 600
                }}>
                  Participant Groups
                </Typography>
              </Stack>
            
            <FormGroup>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={includeAllParticipants}
                    onChange={(e) => {
                      setIncludeAllParticipants(e.target.checked);
                      if (e.target.checked) {
                        setSelectedGroups([]);
                      }
                    }}
                  />
                }
                label="Include all participants (ignore group selection)"
              />
            </FormGroup>

            {!includeAllParticipants && (
              <FormControl fullWidth sx={{ mt: 1.5 }}>
                <FormLabel sx={{ mb: 0.5, fontSize: '0.875rem' }}>
                  Select groups to include in the schedule
                </FormLabel>
                <Select
                  multiple
                  value={selectedGroups}
                  onChange={handleGroupChange}
                  displayEmpty
                  renderValue={(selected) => (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                      {selected.length === 0 ? (
                        <Typography sx={{
                          color: "text.secondary"
                        }}>No groups selected</Typography>
                      ) : (
                        selected.map((groupId) => {
                          const group = projectGroups.find(g => g.id === groupId);
                          return (
                            <Chip 
                              key={groupId} 
                              label={group?.groupName || `Group ${groupId}`}
                              size="small"
                              color="primary"
                              variant="outlined"
                            />
                          );
                        })
                      )}
                    </Box>
                  )}
                >
                  {projectGroups.map((group) => (
                    <MenuItem key={group.id} value={group.id}>
                      <Checkbox checked={selectedGroups.indexOf(group.id) > -1} />
                      <Typography>{group.groupName}</Typography>
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
            </Box>
          </Grid>

          <Grid item xs={12}>
            <Divider />
          </Grid>

          {/* Schedule Options */}
          <Grid item xs={12}>
            <Box>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1.5
                }}>
                <ScheduleIcon color="primary" fontSize="small" />
                <Typography variant="subtitle2" sx={{
                  fontWeight: 600
                }}>
                  Schedule Configuration
                </Typography>
              </Stack>
            
            <FormGroup>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={followProjectHours}
                    onChange={(e) => setFollowProjectHours(e.target.checked)}
                  />
                }
                label="Follow project working hours and calendar"
              />
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  ml: 4,
                  mt: -0.5
                }}>
                When enabled, imported events will respect the project's defined working hours
              </Typography>
              
              <FormControlLabel
                control={
                  <Checkbox
                    checked={preserveExistingEvents}
                    onChange={(e) => setPreserveExistingEvents(e.target.checked)}
                  />
                }
                label="Preserve existing events (don't overwrite)"
                sx={{ mt: 1 }}
              />
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  ml: 4,
                  mt: -0.5
                }}>
                Keep current events and add new ones alongside them
              </Typography>
            </FormGroup>
            </Box>
          </Grid>

          <Grid item xs={12}>
            <Divider />
          </Grid>

          {/* Role Assignment */}
          <Grid item xs={12}>
            <Box>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1.5
                }}>
                <RoleIcon color="primary" fontSize="small" />
                <Typography variant="subtitle2" sx={{
                  fontWeight: 600
                }}>
                  Role-Based Assignment
                </Typography>
              </Stack>
            
            <FormGroup>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={assignByRole}
                    onChange={(e) => {
                      setAssignByRole(e.target.checked);
                      if (!e.target.checked) {
                        setSelectedRoles([]);
                      }
                    }}
                  />
                }
                label="Assign events based on participant roles"
              />
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  ml: 4,
                  mt: -0.5
                }}>
                Only assign events to participants with specific roles
              </Typography>
            </FormGroup>

            {assignByRole && (
              <FormControl fullWidth sx={{ mt: 1.5 }}>
                <FormLabel sx={{ mb: 0.5, fontSize: '0.875rem' }}>
                  Select roles to include in assignments
                </FormLabel>
                <Select
                  multiple
                  value={selectedRoles}
                  onChange={handleRoleChange}
                  displayEmpty
                  renderValue={(selected) => (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                      {selected.length === 0 ? (
                        <Typography sx={{
                          color: "text.secondary"
                        }}>No roles selected</Typography>
                      ) : (
                        selected.map((roleId) => {
                          const role = availableRoles.find(r => r.id === roleId);
                          return (
                            <Chip 
                              key={roleId} 
                              label={role?.title || `Role ${roleId}`}
                              size="small"
                              color="secondary"
                              variant="outlined"
                            />
                          );
                        })
                      )}
                    </Box>
                  )}
                >
                  {availableRoles.map((role) => (
                    <MenuItem key={role.id} value={role.id}>
                      <Checkbox checked={selectedRoles.indexOf(role.id) > -1} />
                      <Typography>{role.title}</Typography>
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            )}
            </Box>
          </Grid>

          {/* Progress Display */}
          {importInProgress && (
            <Grid item xs={12}>
              <Alert severity="info">
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <CircularProgress size={16} />
                  <Typography variant="body2">Importing training plan...</Typography>
                </Box>
              </Alert>
            </Grid>
          )}

          {/* The server's reason, or a general sentence */}
          {failure && (
            <Grid item xs={12}>
              <Alert severity="error">{failure}</Alert>
            </Grid>
          )}

          {/* Validation Alert */}
          {!isValid && !importInProgress && (
            <Grid item xs={12}>
              <Alert severity="warning">
                {!selectedTrainingPlan ? 
                  'Please select a training plan to import' : 
                  'Please select at least one group or enable "Include all participants"'
                }
              </Alert>
            </Grid>
          )}

          {/* When the sessions are planned */}
          {projectSettings && (
            <Grid item xs={12}>
              <Divider sx={{ mb: 2 }} />
              {savedZone.isMissing && (
                <Box sx={{ mb: 1.5 }}>
                  <TimezoneSelect
                    value={timeZone}
                    onChange={setChosenZone}
                    label="Project Timezone"
                    helperText="This project has no time zone yet. Yours is filled in. The import saves it in the project's settings."
                  />
                </Box>
              )}
              <Typography variant="body2">{planningHours(projectSettings, timeZone)}</Typography>
            </Grid>
          )}

          {/* Action Buttons */}
          <Grid item xs={12}>
            <Divider sx={{ mb: 1.5 }} />
            <Stack direction="row" spacing={2} sx={{
              justifyContent: "flex-end"
            }}>
              <Button 
                onClick={onClose} 
                disabled={importInProgress}
                variant="outlined"
              >
                {importInProgress ? 'Close' : 'Cancel'}
              </Button>
              <Button 
                onClick={handleSubmit}
                disabled={!isValid || importInProgress}
                variant="contained"
                startIcon={importInProgress ? <CircularProgress size={16} /> : <ImportIcon />}
              >
                {importInProgress ? 'Importing...' : 'Import Schedule'}
              </Button>
            </Stack>
          </Grid>
        </Grid>
        </>
        )}
      </MainCard>
    </Dialog>
  );
};

export default ImportOptionsDialog;