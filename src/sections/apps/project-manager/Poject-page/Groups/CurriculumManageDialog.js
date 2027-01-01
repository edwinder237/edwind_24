import React, { useState, useEffect } from 'react';
import { useDispatch } from 'store';
import { answerOf, refusalText } from 'utils/refusalText';
import NotLoaded from 'components/NotLoaded';
import { refreshAnswers } from 'store/api/projectApi';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Box,
  Typography,
  Stack,
  Button,
  Card,
  CardContent,
  Chip,
  IconButton,
  Alert,
  Snackbar,
  Grid,
  Divider,
  List,
  ListItem,
  ListItemText,
  ListItemSecondaryAction,
  TextField,
  InputAdornment,
  Paper,
  Avatar,
  Skeleton,
  CircularProgress
} from '@mui/material';
import {
  CloseOutlined,
  BookOutlined,
  PlusOutlined,
  DeleteOutlined,
  SearchOutlined,
  InfoCircleOutlined,
  CheckCircleOutlined,
  TeamOutlined
} from '@ant-design/icons';

const CurriculumManageDialog = ({ open, onClose, group, projectId, onRefresh }) => {
  const dispatch = useDispatch();
  const [availableCurriculums, setAvailableCurriculums] = useState([]);
  const [assignedCurriculums, setAssignedCurriculums] = useState([]);
  const [availableFailed, setAvailableFailed] = useState(false);
  const [assignedFailed, setAssignedFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [notification, setNotification] = useState({ open: false, message: '', severity: 'success' });

  // Centralized refresh function - delegates to parent via callback
  // Parent component uses RTK Query which will auto-invalidate caches
  const refreshGroupsData = async () => {
    dispatch(refreshAnswers({ type: 'GroupCurriculum', id: group.id })); // The group's own list of curriculums
    if (onRefresh) {
      try {
        await onRefresh(); // Parent component handles refresh via RTK Query
      } catch (error) {
        console.error('Error in parent refresh callback:', error);
      }
    }
  };

  // Fetch available curriculums for this group
  const fetchAvailableCurriculums = async () => {
    if (!group?.id) return;
    
    try {
      setLoading(true);
      setAvailableFailed(false);
      const data = await answerOf(await fetch(`/api/groups/fetch-available-curriculums?groupId=${group.id}`));
      setAvailableCurriculums(data.availableCurriculums || []);
    } catch (error) {
      console.error('Error fetching available curriculums:', error);
      setAvailableFailed(true);
    } finally {
      setLoading(false);
    }
  };

  // Fetch curriculums already assigned to this group
  const fetchAssignedCurriculums = async () => {
    if (!group?.id) return;
    
    setAssignedFailed(false);
    try {
      const data = await answerOf(await fetch(`/api/groups/fetch-group-curriculums?groupId=${group.id}`));
      setAssignedCurriculums(data.curriculums || []);
    } catch (error) {
      console.error('Error fetching assigned curriculums:', error);
      setAssignedFailed(true);
    }
  };

  // Assign curriculum to group
  const assignCurriculumToGroup = async (curriculumId) => {
    try {
      const response = await fetch('/api/groups/assign-curriculum', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          groupId: group.id, 
          curriculumId,
        })
      });
      
      const result = await answerOf(response);
      
      if (result.success) {
        showNotification('Curriculum assigned successfully', 'success');
        // First refresh local dialog data
        await Promise.all([
          fetchAvailableCurriculums(),
          fetchAssignedCurriculums()
        ]);
        // Then refresh groups data with progress recalculation
        await refreshGroupsData();
      } else {
        showNotification(result.error || 'Failed to assign curriculum', 'error');
      }
    } catch (error) {
      console.error('Error assigning curriculum:', error);
      showNotification(refusalText(error, 'Failed to assign curriculum'), 'error');
    }
  };

  // Remove curriculum from group
  const removeCurriculumFromGroup = async (curriculumId) => {
    try {
      const response = await fetch('/api/groups/remove-curriculum', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          groupId: group.id, 
          curriculumId
        })
      });
      
      const result = await answerOf(response);
      
      if (result.success) {
        showNotification('Curriculum removed successfully', 'success');
        // First refresh local dialog data
        await Promise.all([
          fetchAvailableCurriculums(),
          fetchAssignedCurriculums()
        ]);
        // Then refresh groups data with progress recalculation
        await refreshGroupsData();
      } else {
        showNotification(result.error || 'Failed to remove curriculum', 'error');
      }
    } catch (error) {
      console.error('Error removing curriculum:', error);
      showNotification(refusalText(error, 'Failed to remove curriculum'), 'error');
    }
  };

  const showNotification = (message, severity) => {
    setNotification({ open: true, message, severity });
  };

  const closeNotification = () => {
    setNotification({ open: false, message: '', severity: 'success' });
  };

  // Filter curriculums based on search term
  const filteredAvailableCurriculums = availableCurriculums.filter(curriculum =>
    curriculum.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
    curriculum.description?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  useEffect(() => {
    if (open && group?.id) {
      // Clear previous data to ensure fresh load
      setAvailableCurriculums([]);
      setAssignedCurriculums([]);
      setSearchTerm('');

      // Fetch fresh data directly from API
      // No need to dispatch Redux actions - this dialog manages its own local state
      fetchAvailableCurriculums();
      fetchAssignedCurriculums();
    }
  }, [open, group?.id]);

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        maxWidth="lg"
        fullWidth
        slotProps={{
          paper: {
          sx: {
            height: '80vh',
          }
          }
        }}
      >
        <DialogTitle>
          <Stack
            direction="row"
            sx={{
              justifyContent: "space-between",
              alignItems: "center"
            }}>
            <Stack direction="row" spacing={2} sx={{
              alignItems: "center"
            }}>
              <Avatar sx={{ bgcolor: 'primary.main' }}>
                <TeamOutlined />
              </Avatar>
              <Box>
                <Typography variant="h5" sx={{
                  fontWeight: "bold"
                }}>
                  Manage Group Curriculums
                </Typography>
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>
                  {group?.groupName} - Assign curriculums to this group
                </Typography>
              </Box>
            </Stack>
            <IconButton onClick={onClose} size="large">
              <CloseOutlined />
            </IconButton>
          </Stack>
        </DialogTitle>

        <Divider />

        <DialogContent sx={{ p: 3 }}>
          {/* Search */}
          <TextField
            fullWidth
            placeholder="Search curriculums..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            sx={{ mb: 3 }}
            slotProps={{
              input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchOutlined />
                </InputAdornment>
              ),
              }
            }}
          />

          {/* Content */}
          <Grid container spacing={3} sx={{ height: 'calc(100% - 80px)' }}>
            {/* Available Curriculums */}
            <Grid
              size={{
                xs: 12,
                md: 6
              }}>
              <Paper sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column' }}>
                <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                  <PlusOutlined />
                  Available Curriculums ({filteredAvailableCurriculums.length})
                </Typography>
                
                <Box sx={{ flex: 1, overflow: 'auto' }}>
                  {loading ? (
                    <Stack spacing={2}>
                      {[1, 2, 3].map((item) => (
                        <Skeleton key={item} variant="rectangular" height={120} />
                      ))}
                    </Stack>
                  ) : availableFailed ? (
                    <NotLoaded what="The available curriculums" onRetry={fetchAvailableCurriculums} />
                  ) : filteredAvailableCurriculums.length === 0 ? (
                    <Box sx={{ textAlign: 'center', py: 4 }}>
                      <Typography sx={{
                        color: "text.secondary"
                      }}>
                        {searchTerm ? 'No curriculums match your search' : 'No curriculums available to assign'}
                      </Typography>
                      <Typography
                        variant="body2"
                        sx={{
                          color: "text.secondary",
                          mt: 1
                        }}>
                        Add curriculums to the project first to assign them to groups
                      </Typography>
                    </Box>
                  ) : (
                    <Stack spacing={2}>
                      {filteredAvailableCurriculums.map((curriculum) => (
                        <Card key={curriculum.id} sx={{ border: '1px solid #e0e0e0' }}>
                          <CardContent>
                            <Stack
                              direction="row"
                              sx={{
                                justifyContent: "space-between",
                                alignItems: "flex-start"
                              }}>
                              <Box sx={{ flex: 1 }}>
                                <Typography variant="subtitle1" sx={{
                                  fontWeight: "bold"
                                }}>
                                  {curriculum.title}
                                </Typography>
                                {curriculum.description && (
                                  <Typography
                                    variant="body2"
                                    sx={{
                                      color: "text.secondary",
                                      mt: 0.5
                                    }}>
                                    {curriculum.description}
                                  </Typography>
                                )}
                                <Chip 
                                  size="small" 
                                  label="Available"
                                  color="primary"
                                  variant="outlined"
                                  sx={{ mt: 1 }}
                                />
                              </Box>
                              
                              <Button
                                size="small"
                                variant="contained"
                                startIcon={<PlusOutlined />}
                                onClick={() => assignCurriculumToGroup(curriculum.id)}
                              >
                                Assign
                              </Button>
                            </Stack>
                          </CardContent>
                        </Card>
                      ))}
                    </Stack>
                  )}
                </Box>
              </Paper>
            </Grid>

            {/* Assigned Curriculums */}
            <Grid
              size={{
                xs: 12,
                md: 6
              }}>
              <Paper sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column' }}>
                <Typography variant="h6" sx={{ mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                  <CheckCircleOutlined />
                  Assigned Curriculums ({assignedCurriculums.length})
                </Typography>
                
                <Box sx={{ flex: 1, overflow: 'auto' }}>
                  {assignedFailed ? (
                    <NotLoaded what="The group's curriculums" onRetry={fetchAssignedCurriculums} />
                  ) : assignedCurriculums.length === 0 ? (
                    <Box sx={{ textAlign: 'center', py: 4 }}>
                      <Typography sx={{
                        color: "text.secondary"
                      }}>
                        No curriculums assigned to this group yet
                      </Typography>
                    </Box>
                  ) : (
                    <Stack spacing={2}>
                      {assignedCurriculums.map((assignment) => {
                        const curriculum = assignment.curriculum;
                        
                        return (
                          <Card 
                            key={assignment.assignmentId} 
                            sx={{ border: '1px solid #4caf50' }}
                          >
                            <CardContent>
                              <Stack
                                direction="row"
                                sx={{
                                  justifyContent: "space-between",
                                  alignItems: "flex-start"
                                }}>
                                <Box sx={{ flex: 1 }}>
                                  <Typography variant="subtitle1" sx={{
                                    fontWeight: "bold"
                                  }}>
                                    {curriculum.title}
                                  </Typography>
                                  {curriculum.description && (
                                    <Typography
                                      variant="body2"
                                      sx={{
                                        color: "text.secondary",
                                        mt: 0.5
                                      }}>
                                      {curriculum.description}
                                    </Typography>
                                  )}
                                  <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                                    <Chip 
                                      size="small" 
                                      label={`${curriculum.courseCount} courses`}
                                      color="primary"
                                      variant="outlined"
                                    />
                                    <Chip 
                                      size="small" 
                                      label="Active"
                                      color="success"
                                    />
                                  </Stack>
                                  {assignment.assignedAt && (
                                    <Typography
                                      variant="caption"
                                      sx={{
                                        color: "text.secondary",
                                        mt: 0.5,
                                        display: 'block'
                                      }}>
                                      Assigned: {new Date(assignment.assignedAt).toLocaleDateString()}
                                    </Typography>
                                  )}
                                </Box>
                                
                                <IconButton
                                  size="small"
                                  color="error"
                                  onClick={() => removeCurriculumFromGroup(curriculum.id)}
                                >
                                  <DeleteOutlined />
                                </IconButton>
                              </Stack>
                            </CardContent>
                          </Card>
                        );
                      })}
                    </Stack>
                  )}
                </Box>
              </Paper>
            </Grid>
          </Grid>
        </DialogContent>

        <DialogActions sx={{ p: 3, pt: 2 }}>
          <Button onClick={onClose} variant="outlined">
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Notification Snackbar */}
      <Snackbar
        open={notification.open}
        autoHideDuration={4000}
        onClose={closeNotification}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Alert 
          onClose={closeNotification} 
          severity={notification.severity}
          sx={{ width: '100%' }}
        >
          {notification.message}
        </Alert>
      </Snackbar>
    </>
  );
};

export default CurriculumManageDialog;