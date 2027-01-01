import {
  Typography,
  Button,
  Stack,
  Dialog,
  TextField,
  Chip,
  Avatar,
  Tooltip,
  IconButton,
  Box,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Grid,
  Divider,
  Badge,
  Tab,
  Tabs,
  Paper,
  List,
  ListItem,
  ListItemAvatar,
  ListItemText,
  ListItemSecondaryAction,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Switch,
  FormControlLabel
} from '@mui/material';

import { 
  UserOutlined, 
  EditTwoTone, 
  DeleteTwoTone, 
  MailOutlined, 
  PhoneOutlined,
  GlobalOutlined,
  HomeOutlined,
  BankOutlined,
  TeamOutlined,
  ProjectOutlined,
  DownOutlined,
  PlusOutlined,
  UsergroupAddOutlined,
  EyeOutlined
} from '@ant-design/icons';
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useDispatch, useSelector } from 'store';
import { useRouter } from 'next/router';
import axios from 'utils/axios';

// project import
import Layout from 'layout';
import Page from 'components/Page';
import MainCard from 'components/MainCard';
import ScrollX from 'components/ScrollX';
import AppTable, { SelectionCell, SelectionHeader } from 'components/AppTable';
import LocationAutocomplete from 'components/LocationAutocomplete';
import DeleteCard from 'components/cards/DeleteCard';
import {
  getTrainingRecipients,
  updateTrainingRecipient,
  deleteTrainingRecipient,
  clearError,
  clearSuccess
} from 'store/reducers/trainingRecipients';
import { PROJECT_STATUS_CONFIG, projectStatusOf } from 'constants/index';
import { openSnackbar } from 'store/reducers/snackbar';
import { getProjects } from 'store/reducers/project';
import {
  useAddParticipantMutation,
  useGetAvailableRolesQuery,
  useRemoveParticipantMutation,
  useUpdateParticipantMutation
} from 'store/api/projectApi';
import { refusalText } from 'utils/refusalText';
import { readProjectDay } from 'utils/projectDays';

const emptyParticipantForm = { firstName: '', lastName: '', email: '', roleId: '' };

// ==============================|| PROJECT MANAGER TRAINING RECIPIENTS ||============================== //

const TrainingRecipients = () => {
  const dispatch = useDispatch();
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [participantDialogOpen, setParticipantDialogOpen] = useState(false);
  const [selectedProject, setSelectedProject] = useState(null);
  const [projectParticipants, setProjectParticipants] = useState({});
  const [loadingParticipants, setLoadingParticipants] = useState(false);
  const [expandedProjects, setExpandedProjects] = useState({});
  const [tabValue, setTabValue] = useState(0);
  const [participantFormData, setParticipantFormData] = useState(emptyParticipantForm);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    contactPerson: '',
    email: '',
    phone: '',
    address: '',
    website: '',
    industry: '',
    notes: '',
    location: null,
  });
  const [selectedLocation, setSelectedLocation] = useState(null);
  const [currentRecipient, setCurrentRecipient] = useState(null);
  const [currentParticipant, setCurrentParticipant] = useState(null);
  const [editParticipantOpen, setEditParticipantOpen] = useState(false);
  const [removeDialogOpen, setRemoveDialogOpen] = useState(false);
  const [participantToRemove, setParticipantToRemove] = useState(null);
  const [addParticipant, { isLoading: isAddingParticipant }] = useAddParticipantMutation();
  const [updateParticipant, { isLoading: isUpdatingParticipant }] = useUpdateParticipantMutation();
  const [removeParticipant] = useRemoveParticipantMutation();
  const { data: projectRoles = [] } = useGetAvailableRolesQuery(selectedProject?.id, { skip: !selectedProject });
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [recipientToDelete, setRecipientToDelete] = useState(null);
  const [showArchived, setShowArchived] = useState(false);

  // Redux state
  const {
    trainingRecipients,
    loading,
    submitting,
    error,
    success,
    response
  } = useSelector((state) => state.trainingRecipients);

  const { projects } = useSelector((state) => state.projects);

  // Filter training recipients based on archived status
  const filteredRecipients = useMemo(() => {
    if (!trainingRecipients) return [];
    return trainingRecipients.filter(recipient => {
      if (showArchived) {
        return recipient.status === 'archived';
      }
      return recipient.status === 'active';
    });
  }, [trainingRecipients, showArchived]);

  // Load data on component mount
  useEffect(() => {
    dispatch(getTrainingRecipients());
    dispatch(getProjects());
  }, [dispatch]);

  // The person's own role stays in the list when it is no longer active
  const currentRole = currentParticipant?.participant?.role;
  const editRoles = !currentRole || projectRoles.some((role) => role.id === currentRole.id) ? projectRoles : [currentRole, ...projectRoles];

  const showMessage = (message, color) => dispatch(openSnackbar({
    open: true,
    message,
    variant: 'alert',
    alert: { color },
    close: false,
  }));

  // Fetch participants for a specific project; again after a change
  const fetchProjectParticipants = async (projectId, { again = false } = {}) => {
    if (projectParticipants[projectId] && !again) return;
    
    setLoadingParticipants(true);
    try {
      const response = await axios.post('/api/projects/fetchParticipants', {
        projectId: projectId
      });
      setProjectParticipants(prev => ({
        ...prev,
        [projectId]: response.data || []
      }));
    } catch (error) {
      console.error('Error fetching participants:', error);
      dispatch(openSnackbar({
        open: true,
        message: 'Failed to fetch participants',
        variant: 'alert',
        alert: { color: 'error' },
        close: false,
      }));
    } finally {
      setLoadingParticipants(false);
    }
  };

  // Handle project expansion
  const handleProjectExpand = useCallback(async (projectId) => {
    const isExpanded = expandedProjects[projectId];
    setExpandedProjects(prev => ({
      ...prev,
      [projectId]: !isExpanded
    }));
    
    if (!isExpanded && !projectParticipants[projectId]) {
      await fetchProjectParticipants(projectId);
    }
  }, [expandedProjects, projectParticipants]);

  // Open participant dialog for a specific project
  const handleAddParticipantToProject = (project) => {
    setSelectedProject(project);
    setParticipantDialogOpen(true);
    fetchProjectParticipants(project.id);
  };

  // The form's text fields, without the spaces around them; null when one is empty
  const readParticipantForm = () => {
    const [firstName, lastName, email] = [participantFormData.firstName, participantFormData.lastName, participantFormData.email].map((text) => text.trim());
    if (firstName && lastName && email) return { firstName, lastName, email };
    showMessage('Please fill in all required fields', 'warning');
    return null;
  };

  // Handle adding participant to project
  const handleAddParticipant = async () => {
    const details = readParticipantForm();
    if (!details) return;

    try {
      const added = await addParticipant({
        projectId: selectedProject.id,
        participantData: { participant: { ...details, roleId: participantFormData.roleId || null } }
      }).unwrap();
      showMessage(added.message || 'Participant added successfully', 'success');
      handleCloseParticipantDialog();
      await fetchProjectParticipants(selectedProject.id, { again: true });
    } catch (error) {
      showMessage(refusalText(error, 'Failed to add participant'), 'error');
    }
  };

  // Handle updating participant
  const handleUpdateParticipant = async () => {
    if (!currentParticipant) return;
    const details = readParticipantForm();
    if (!details) return;

    const roleId = participantFormData.roleId;
    const roleChanged = roleId !== (currentParticipant.participant.role?.id ?? '');

    try {
      await updateParticipant({
        participantId: currentParticipant.participant.id,
        updates: { ...details, ...(roleChanged && { role: roleId ? { id: roleId } : null }) },
        projectId: selectedProject.id
      }).unwrap();
      showMessage('Participant updated successfully', 'success');
      handleCloseEditParticipant();
      // The same person can be in several projects
      await Promise.all(Object.keys(projectParticipants).map((projectId) => fetchProjectParticipants(projectId, { again: true })));
    } catch (error) {
      showMessage(refusalText(error, 'Failed to update participant'), 'error');
    }
  };

  // Removing asks first
  const handleAskToRemove = (participant, project) => {
    setParticipantToRemove({ id: participant.id, name: `${participant.participant?.firstName ?? ''} ${participant.participant?.lastName ?? ''}`.trim(), project });
    setRemoveDialogOpen(true);
  };

  const handleRemoveParticipant = async () => {
    if (!removeDialogOpen) return; // A second click while the question closes
    const { id, project } = participantToRemove;
    setRemoveDialogOpen(false);

    try {
      await removeParticipant({ projectId: project.id, participantId: id }).unwrap();
      showMessage('Participant removed successfully', 'success');
      await fetchProjectParticipants(project.id, { again: true });
    } catch (error) {
      showMessage(refusalText(error, 'Failed to remove participant'), 'error');
    }
  };

  const handleCloseParticipantDialog = () => {
    if (isAddingParticipant) return; // Prevent closing while saving
    setParticipantDialogOpen(false);
    setParticipantFormData(emptyParticipantForm);
  };

  const handleEditParticipant = (participant, project) => {
    setCurrentParticipant(participant);
    setSelectedProject(project);
    setParticipantFormData({
      firstName: participant.participant?.firstName || '',
      lastName: participant.participant?.lastName || '',
      email: participant.participant?.email || '',
      roleId: participant.participant?.role?.id ?? ''
    });
    setEditParticipantOpen(true);
  };

  const handleCloseEditParticipant = () => {
    if (isUpdatingParticipant) return; // Prevent closing while saving
    setEditParticipantOpen(false);
    setParticipantFormData(emptyParticipantForm);
  };

  const handleTabChange = useCallback((event, newValue) => {
    setTabValue(newValue);
  }, []);

  // Handle success/error notifications
  useEffect(() => {
    if (success && response) {
      dispatch(openSnackbar({
        open: true,
        message: response.message || 'Operation completed successfully',
        variant: 'alert',
        alert: { color: 'success' },
        close: false,
      }));
      dispatch(clearSuccess());
    }
  }, [success, response, dispatch]);

  useEffect(() => {
    if (error) {
      dispatch(openSnackbar({
        open: true,
        message: error,
        variant: 'alert',
        alert: { color: 'error' },
        close: false,
      }));
      dispatch(clearError());
    }
  }, [error, dispatch]);


  const handleEditClickOpen = (recipient) => {
    setCurrentRecipient(recipient);
    setFormData({...recipient, location: recipient.location || null});
    // Initialize location if exists
    if (recipient.location) {
      setSelectedLocation({
        description: recipient.address || '',
        place_id: recipient.location.place_id || null
      });
    } else {
      setSelectedLocation(null);
    }
    setEditOpen(true);
  };

  const handleEditClose = () => {
    if (submitting) return; // Prevent closing during submission
    setEditOpen(false);
    setCurrentRecipient(null);
    setSelectedLocation(null);
    setFormData({
      name: '',
      description: '',
      contactPerson: '',
      email: '',
      phone: '',
      address: '',
      website: '',
      industry: '',
      notes: '',
      location: null,
    });
  };

  const handleChange = useCallback((e) => {
    setFormData(prev => ({ ...prev, [e.target.name]: e.target.value }));
  }, []);

  const handleLocationChange = (locationData) => {
    setFormData(prev => ({
      ...prev,
      address: locationData?.formatted_address || '',
      location: locationData || null
    }));
  };


  const handleUpdate = async () => {
    if (!currentRecipient || !formData.name) {
      dispatch(openSnackbar({
        open: true,
        message: 'Please fill in required field: Organization Name',
        variant: 'alert',
        alert: { color: 'warning' },
        close: false,
      }));
      return;
    }

    try {
      await dispatch(updateTrainingRecipient({
        id: currentRecipient.id,
        ...formData
      }));
      handleEditClose();
    } catch (error) {
      // Error is handled by Redux and useEffect
      console.error('Error updating training recipient:', error);
    }
  };

  const handleDelete = (recipient) => {
    setRecipientToDelete(recipient);
    setDeleteDialogOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!recipientToDelete) return;

    try {
      await dispatch(deleteTrainingRecipient(recipientToDelete.id));
      setDeleteDialogOpen(false);
      setRecipientToDelete(null);
    } catch (error) {
      // Error is handled by Redux and useEffect
      console.error('Error deleting training recipient:', error);
    }
  };

  const handleCancelDelete = () => {
    setDeleteDialogOpen(false);
    setRecipientToDelete(null);
  };

  const handleArchive = async () => {
    if (!recipientToDelete) return;

    try {
      // Update the training recipient status to 'archived'
      await dispatch(updateTrainingRecipient({
        id: recipientToDelete.id,
        status: 'archived'
      }));

      dispatch(openSnackbar({
        open: true,
        message: 'Training recipient archived successfully',
        variant: 'alert',
        alert: { color: 'success' },
        close: false
      }));

      setDeleteDialogOpen(false);
      setRecipientToDelete(null);

      // Refresh the list
      dispatch(getTrainingRecipients());
    } catch (error) {
      console.error('Error archiving training recipient:', error);
    }
  };

  // Get projects linked to each training recipient
  const getProjectsForRecipient = useCallback((recipientId) => {
    if (!projects) return [];
    return projects.filter(project => 
      project.trainingRecipientId === recipientId || 
      project.training_recipient_id === recipientId
    );
  }, [projects]);

  // Get participant count for a project
  const getParticipantCount = useCallback((projectId) => {
    return projectParticipants[projectId]?.length || 0;
  }, [projectParticipants]);

  // Define columns for AppTable
  const columns = useMemo(() => [
    {
      title: "Row Selection",
      Header: SelectionHeader,
      accessor: "selection",
      Cell: SelectionCell,
      disableSortBy: true,
    },
    {
      Header: "ID",
      accessor: "id",
      className: "cell-center",
      disableFilters: true,
    },
    {
      Header: "Organization",
      accessor: "name",
      Cell: ({ row }) => {
        const { name, industry, contactPerson } = row.original;
        const linkedProjects = getProjectsForRecipient(row.original.id);
        return (
          <Stack direction="row" spacing={1.5} sx={{
            alignItems: "center"
          }}>
            <Badge badgeContent={linkedProjects.length} color="primary">
              <Avatar sx={{ bgcolor: 'primary.main', width: 40, height: 40 }}>
                <BankOutlined />
              </Avatar>
            </Badge>
            <Stack spacing={0}>
              <Typography variant="subtitle2" sx={{
                fontWeight: 600
              }}>{name}</Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {contactPerson} • {industry}
              </Typography>
              <Typography variant="caption" color="primary">
                {linkedProjects.length} training project{linkedProjects.length !== 1 ? 's' : ''}
              </Typography>
            </Stack>
          </Stack>
        );
      },
    },
    {
      Header: "Contact Info",
      accessor: "email",
      Cell: ({ row }) => {
        const { email, phone } = row.original;
        return (
          <Stack spacing={0.5}>
            {email && (
              <Stack direction="row" spacing={0.5} sx={{
                alignItems: "center"
              }}>
                <MailOutlined style={{ fontSize: '14px', color: '#666' }} />
                <Typography variant="body2">{email}</Typography>
              </Stack>
            )}
            {phone && (
              <Stack direction="row" spacing={0.5} sx={{
                alignItems: "center"
              }}>
                <PhoneOutlined style={{ fontSize: '14px', color: '#666' }} />
                <Typography variant="body2">{phone}</Typography>
              </Stack>
            )}
          </Stack>
        );
      },
    },
    {
      Header: "Industry",
      accessor: "industry",
      Cell: ({ value }) => (
        <Chip 
          label={value || 'N/A'} 
          size="small" 
          variant="outlined"
          color="primary"
        />
      ),
    },
    {
      Header: "Projects & Participants",
      id: "projects",
      accessor: row => row._count?.projects || 0,
      Cell: ({ row }) => {
        // Use _count from API data for accurate counts
        const projectCount = row.original._count?.projects || 0;
        const participantCount = row.original._count?.participants || 0;

        return (
          <Stack spacing={0.5}>
            <Stack direction="row" spacing={0.5} sx={{
              alignItems: "center"
            }}>
              <ProjectOutlined style={{ fontSize: '14px', color: '#666' }} />
              <Typography variant="body2">
                {projectCount} Project{projectCount !== 1 ? 's' : ''}
              </Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} sx={{
              alignItems: "center"
            }}>
              <TeamOutlined style={{ fontSize: '14px', color: '#666' }} />
              <Typography variant="body2">
                {participantCount} Total Participant{participantCount !== 1 ? 's' : ''}
              </Typography>
            </Stack>
          </Stack>
        );
      },
    },
    {
      Header: "Actions",
      className: "cell-center",
      disableSortBy: true,
      Cell: ({ row }) => (
        <Stack
          direction="row"
          spacing={0}
          sx={{
            alignItems: "center",
            justifyContent: "center"
          }}>
          <Tooltip title="View Details">
            <IconButton 
              size="small" 
              color="info"
              onClick={(e) => {
                e.stopPropagation();
                router.push(`/project-manager/training-recipients/${row.original.id}`);
              }}
            >
              <EyeOutlined />
            </IconButton>
          </Tooltip>
          <Tooltip title="Edit">
            <IconButton 
              size="small" 
              color="primary"
              onClick={(e) => {
                e.stopPropagation();
                handleEditClickOpen(row.original);
              }}
            >
              <EditTwoTone />
            </IconButton>
          </Tooltip>
          <Tooltip title="Delete">
            <IconButton 
              size="small" 
              color="error"
              onClick={(e) => {
                e.stopPropagation();
                handleDelete(row.original);
              }}
            >
              <DeleteTwoTone />
            </IconButton>
          </Tooltip>
        </Stack>
      ),
    },
  ], [projects, projectParticipants, getProjectsForRecipient, getParticipantCount, router]);

  return (
    <Page title="Training Recipients & Participants">
      <Stack spacing={1} sx={{ mb: 3 }}>
        <Typography variant="h4">
          Training Recipients & Participants Management
        </Typography>
        <Typography variant="body1" sx={{
          color: "text.secondary"
        }}>
          Manage training recipient organizations, view their linked projects, and manage participant enrollments.
        </Typography>
      </Stack>

      <Stack
        direction="row"
        sx={{
          justifyContent: "space-between",
          alignItems: "center",
          mb: 2
        }}>
        <Box sx={{ borderBottom: 1, borderColor: 'divider', flexGrow: 1 }}>
          <Tabs value={tabValue} onChange={handleTabChange} aria-label="training management tabs">
            <Tab
              icon={<BankOutlined />}
              label="Organizations"
              iconPosition="start"
            />
            <Tab
              icon={<TeamOutlined />}
              label="Projects & Participants"
              iconPosition="start"
            />
          </Tabs>
        </Box>
        <FormControlLabel
          control={
            <Switch
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              color="primary"
            />
          }
          label={showArchived ? "Showing Archived" : "Showing Active"}
          sx={{ ml: 2 }}
        />
      </Stack>

      {/* Organizations Tab */}
      {tabValue === 0 && (
        <MainCard content={false}>
          <ScrollX>
            {loading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 400 }}>
                <Typography>Loading training recipients...</Typography>
              </Box>
            ) : (
              <AppTable
                columns={columns}
                data={filteredRecipients}
                initialSortBy={{ id: "name", desc: false }}
                initialHiddenColumns={["id"]}
                responsiveHiddenColumns={["industry"]}
                csvFilename="training-recipients-list.csv"
                emptyMessage={showArchived ? "No archived training recipients found" : "No active training recipients found"}
                showRowSelection={true}
                showPagination={true}
                showGlobalFilter={true}
                showCSVExport={true}
                showSorting={true}
                onRowClick={(row) => router.push(`/project-manager/training-recipients/${row.original.id}`)}
              />
            )}
          </ScrollX>
        </MainCard>
      )}

      {/* Projects & Participants Tab */}
      {tabValue === 1 && (
        <Box>
          <Grid container spacing={3}>
            {projects?.length > 0 ? (
              projects.map((project) => {
                const isExpanded = expandedProjects[project.id];
                const participants = projectParticipants[project.id] || [];
                return (
                  <Grid item xs={12} key={project.id}>
                    <Accordion 
                      expanded={isExpanded} 
                      onChange={() => handleProjectExpand(project.id)}
                      sx={{ 
                        boxShadow: 2,
                        '&:before': { display: 'none' },
                        borderRadius: 1
                      }}
                    >
                      <AccordionSummary
                        component="div"
                        expandIcon={<DownOutlined />}
                        sx={{ 
                          backgroundColor: 'action.hover',
                          '&:hover': { backgroundColor: 'action.selected' }
                        }}
                      >
                        <Stack
                          direction="row"
                          spacing={2}
                          sx={{
                            alignItems: "center",
                            width: "100%"
                          }}>
                          <Avatar sx={{ bgcolor: 'primary.main' }}>
                            <ProjectOutlined />
                          </Avatar>
                          <Box sx={{ flexGrow: 1 }}>
                            <Typography variant="h6">{project.title}</Typography>
                            <Stack direction="row" spacing={2}>
                              <Typography variant="caption" sx={{
                                color: "text.secondary"
                              }}>
                                Status: <Chip label={PROJECT_STATUS_CONFIG.find(({ value }) => value === projectStatusOf(project.projectStatus))?.label} size="small" color="primary" variant="outlined" />
                              </Typography>
                              <Typography variant="caption" sx={{
                                color: "text.secondary"
                              }}>
                                Start: {readProjectDay(project.project_settings?.startDate || project.startDate, project.project_settings?.timezone)?.toLocaleDateString() ?? 'N/A'}
                              </Typography>
                              <Typography variant="caption" sx={{
                                color: "text.secondary"
                              }}>
                                End: {readProjectDay(project.project_settings?.endDate || project.endDate, project.project_settings?.timezone)?.toLocaleDateString() ?? 'N/A'}
                              </Typography>
                            </Stack>
                          </Box>
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{
                              alignItems: "center",
                              mr: 2
                            }}>
                            <Button
                              variant="contained"
                              size="small"
                              startIcon={<PlusOutlined />}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleAddParticipantToProject(project);
                              }}
                            >
                              Add Participant
                            </Button>
                            <Button
                              variant="outlined"
                              size="small"
                              startIcon={<EyeOutlined />}
                              onClick={(e) => {
                                e.stopPropagation();
                                router.push(`/projects/${project.id}`);
                              }}
                            >
                              View Project
                            </Button>
                          </Stack>
                        </Stack>
                      </AccordionSummary>
                      <AccordionDetails>
                        <Divider sx={{ mb: 2 }} />
                        {loadingParticipants && !participants?.length ? (
                          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
                            <Typography>Loading participants...</Typography>
                          </Box>
                        ) : participants?.length > 0 ? (
                          <List>
                            {participants?.map((participant) => (
                              <ListItem key={participant.id} divider>
                                <ListItemAvatar>
                                  <Avatar sx={{ bgcolor: 'secondary.main' }}>
                                    <UserOutlined />
                                  </Avatar>
                                </ListItemAvatar>
                                <ListItemText
                                  primary={
                                    <Typography variant="subtitle1">
                                      {participant.participant?.firstName} {participant.participant?.lastName}
                                    </Typography>
                                  }
                                  secondary={
                                    <Stack direction="row" spacing={2}>
                                      {participant.participant?.email && (
                                        <Typography variant="caption" sx={{
                                          color: "text.secondary"
                                        }}>
                                          <MailOutlined style={{ fontSize: 12, marginRight: 4 }} />
                                          {participant.participant.email}
                                        </Typography>
                                      )}
                                      <Typography variant="caption" sx={{
                                        color: "text.secondary"
                                      }}>
                                        Role: {participant.participant?.role?.title || 'No role'}
                                      </Typography>
                                    </Stack>
                                  }
                                />
                                <ListItemSecondaryAction>
                                  <Stack direction="row" spacing={1}>
                                    <Tooltip title="Edit Participant">
                                      <IconButton 
                                        edge="end" 
                                        size="small"
                                        onClick={() => handleEditParticipant(participant, project)}
                                      >
                                        <EditTwoTone />
                                      </IconButton>
                                    </Tooltip>
                                    <Tooltip title="Remove from Project">
                                      <IconButton 
                                        edge="end" 
                                        size="small" 
                                        color="error"
                                        onClick={() => handleAskToRemove(participant, project)}
                                      >
                                        <DeleteTwoTone />
                                      </IconButton>
                                    </Tooltip>
                                  </Stack>
                                </ListItemSecondaryAction>
                              </ListItem>
                            ))}
                          </List>
                        ) : (
                          <Paper sx={{ p: 3, textAlign: 'center', bgcolor: 'action.hover' }}>
                            <UsergroupAddOutlined style={{ fontSize: 48, color: '#999', marginBottom: 16 }} />
                            <Typography variant="body1" gutterBottom sx={{
                              color: "text.secondary"
                            }}>
                              No participants enrolled yet
                            </Typography>
                            <Button
                              variant="contained"
                              startIcon={<PlusOutlined />}
                              onClick={() => handleAddParticipantToProject(project)}
                              sx={{ mt: 2 }}
                            >
                              Add First Participant
                            </Button>
                          </Paper>
                        )}
                      </AccordionDetails>
                    </Accordion>
                  </Grid>
                );
              })
            ) : (
              <Grid item xs={12}>
                <Paper sx={{ p: 4, textAlign: 'center' }}>
                  <ProjectOutlined style={{ fontSize: 64, color: '#999', marginBottom: 16 }} />
                  <Typography variant="h6" gutterBottom>
                    No Training Projects Found
                  </Typography>
                  <Typography variant="body2" sx={{
                    color: "text.secondary"
                  }}>
                    Create training projects to start enrolling participants
                  </Typography>
                  <Button
                    variant="contained"
                    sx={{ mt: 2 }}
                    onClick={() => router.push('/project-manager/projects/overview')}
                  >
                    Go to Projects
                  </Button>
                </Paper>
              </Grid>
            )}
          </Grid>
        </Box>
      )}

      {/* Edit Training Recipient Dialog */}
      <Dialog 
        open={editOpen} 
        onClose={handleEditClose} 
        maxWidth="md" 
        fullWidth
        sx={{
          '& .MuiDialog-paper': {
            height: '90vh',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column'
          }
        }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
          <MainCard 
            title="Edit Training Recipient"
            sx={{ 
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 0,
              '& .MuiCardContent-root': {
                flex: 1,
                minHeight: 0,
                overflow: 'auto',
                paddingBottom: 0
              }
            }}
          >
            <Stack spacing={3}>
              <TextField
                name="name"
                label="Organization Name"
                fullWidth
                required
                value={formData.name}
                onChange={handleChange}
              />
              <TextField
                name="contactPerson"
                label="Contact Person"
                fullWidth
                value={formData.contactPerson}
                onChange={handleChange}
              />
              <Stack direction="row" spacing={2}>
                <TextField
                  name="email"
                  label="Email Address"
                  type="email"
                  fullWidth
                  value={formData.email}
                  onChange={handleChange}
                />
                <TextField
                  name="phone"
                  label="Phone Number"
                  fullWidth
                  value={formData.phone}
                  onChange={handleChange}
                />
              </Stack>
              <TextField
                name="industry"
                label="Industry"
                fullWidth
                value={formData.industry}
                onChange={handleChange}
              />
              <LocationAutocomplete
                value={selectedLocation}
                onChange={setSelectedLocation}
                onLocationChange={handleLocationChange}
                label="Address"
                placeholder="Search for your company address"
                fullWidth
              />
              <TextField
                name="website"
                label="Website"
                fullWidth
                value={formData.website}
                onChange={handleChange}
              />
              <TextField
                name="description"
                label="Description"
                fullWidth
                multiline
                rows={2}
                value={formData.description}
                onChange={handleChange}
              />
              <TextField
                name="notes"
                label="Notes"
                fullWidth
                multiline
                rows={2}
                value={formData.notes}
                onChange={handleChange}
              />
            </Stack>
          </MainCard>
          <Box 
            sx={{ 
              p: 3, 
              borderTop: 1, 
              borderColor: 'divider',
              backgroundColor: 'background.paper'
            }}
          >
            <Stack direction="row" spacing={2} sx={{
              justifyContent: "flex-end"
            }}>
              <Button onClick={handleEditClose} disabled={submitting}>Cancel</Button>
              <Button 
                onClick={handleUpdate} 
                variant="contained" 
                disabled={submitting}
              >
                {submitting ? 'Updating...' : 'Update'}
              </Button>
            </Stack>
          </Box>
        </Box>
      </Dialog>

      {/* Add Participant Dialog */}
      <Dialog 
        open={participantDialogOpen} 
        onClose={handleCloseParticipantDialog} 
        maxWidth="md" 
        fullWidth
        sx={{
          '& .MuiDialog-paper': {
            height: '90vh',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column'
          }
        }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
          <MainCard 
            title={`Add Participant to ${selectedProject?.title}`}
            sx={{ 
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 0,
              '& .MuiCardContent-root': {
                flex: 1,
                minHeight: 0,
                overflow: 'auto',
                paddingBottom: 0
              }
            }}
          >
            <Stack spacing={3}>
              <Stack direction="row" spacing={2}>
                <TextField
                  name="firstName"
                  label="First Name"
                  fullWidth
                  required
                  value={participantFormData.firstName}
                  onChange={(e) => setParticipantFormData(prev => ({ ...prev, firstName: e.target.value }))}
                />
                <TextField
                  name="lastName"
                  label="Last Name"
                  fullWidth
                  required
                  value={participantFormData.lastName}
                  onChange={(e) => setParticipantFormData(prev => ({ ...prev, lastName: e.target.value }))}
                />
              </Stack>
              <Stack direction="row" spacing={2}>
                <TextField
                  name="email"
                  label="Email Address"
                  type="email"
                  fullWidth
                  required
                  value={participantFormData.email}
                  onChange={(e) => setParticipantFormData(prev => ({ ...prev, email: e.target.value }))}
                />
              </Stack>
              <Stack direction="row" spacing={2}>
                <FormControl fullWidth>
                  <InputLabel id="add-participant-role">Role</InputLabel>
                  <Select
                    labelId="add-participant-role"
                    value={participantFormData.roleId}
                    label="Role"
                    onChange={(e) => setParticipantFormData(prev => ({ ...prev, roleId: e.target.value }))}
                  >
                    <MenuItem value="">No role</MenuItem>
                    {projectRoles.map((role) => (
                      <MenuItem key={role.id} value={role.id}>
                        {role.title}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Stack>
            </Stack>
          </MainCard>
          <Box 
            sx={{ 
              p: 3, 
              borderTop: 1, 
              borderColor: 'divider',
              backgroundColor: 'background.paper'
            }}
          >
            <Stack direction="row" spacing={2} sx={{
              justifyContent: "flex-end"
            }}>
              <Button onClick={handleCloseParticipantDialog}>Cancel</Button>
              <Button 
                onClick={handleAddParticipant} 
                variant="contained"
                disabled={isAddingParticipant}
              >
                {isAddingParticipant ? 'Adding...' : 'Add Participant'}
              </Button>
            </Stack>
          </Box>
        </Box>
      </Dialog>

      {/* Edit Participant Dialog */}
      <Dialog 
        open={editParticipantOpen} 
        onClose={handleCloseEditParticipant} 
        maxWidth="md" 
        fullWidth
        sx={{
          '& .MuiDialog-paper': {
            height: '90vh',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column'
          }
        }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
          <MainCard 
            title={`Edit Participant - ${selectedProject?.title}`}
            sx={{ 
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 0,
              '& .MuiCardContent-root': {
                flex: 1,
                minHeight: 0,
                overflow: 'auto',
                paddingBottom: 0
              }
            }}
          >
            <Stack spacing={3}>
              <Stack direction="row" spacing={2}>
                <TextField
                  name="firstName"
                  label="First Name"
                  fullWidth
                  required
                  value={participantFormData.firstName}
                  onChange={(e) => setParticipantFormData(prev => ({ ...prev, firstName: e.target.value }))}
                />
                <TextField
                  name="lastName"
                  label="Last Name"
                  fullWidth
                  required
                  value={participantFormData.lastName}
                  onChange={(e) => setParticipantFormData(prev => ({ ...prev, lastName: e.target.value }))}
                />
              </Stack>
              <Stack direction="row" spacing={2}>
                <TextField
                  name="email"
                  label="Email Address"
                  type="email"
                  fullWidth
                  required
                  value={participantFormData.email}
                  onChange={(e) => setParticipantFormData(prev => ({ ...prev, email: e.target.value }))}
                />
              </Stack>
              <Stack direction="row" spacing={2}>
                <FormControl fullWidth>
                  <InputLabel id="edit-participant-role">Role</InputLabel>
                  <Select
                    labelId="edit-participant-role"
                    value={participantFormData.roleId}
                    label="Role"
                    onChange={(e) => setParticipantFormData(prev => ({ ...prev, roleId: e.target.value }))}
                  >
                    <MenuItem value="">No role</MenuItem>
                    {editRoles.map((role) => (
                      <MenuItem key={role.id} value={role.id}>
                        {role.title}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
                <TextField
                  label="Training Recipient"
                  fullWidth
                  value={currentParticipant?.participant?.training_recipient?.name || 'None'}
                  helperText="Can't be changed here"
                  slotProps={{
                    input: { readOnly: true }
                  }}
                />
              </Stack>
            </Stack>
          </MainCard>
          <Box 
            sx={{ 
              p: 3, 
              borderTop: 1, 
              borderColor: 'divider',
              backgroundColor: 'background.paper'
            }}
          >
            <Stack direction="row" spacing={2} sx={{
              justifyContent: "flex-end"
            }}>
              <Button onClick={handleCloseEditParticipant}>Cancel</Button>
              <Button 
                onClick={handleUpdateParticipant} 
                variant="contained"
                disabled={isUpdatingParticipant}
              >
                {isUpdatingParticipant ? 'Updating...' : 'Update Participant'}
              </Button>
            </Stack>
          </Box>
        </Box>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <DeleteCard
        open={deleteDialogOpen}
        onClose={handleCancelDelete}
        onDelete={handleConfirmDelete}
        onArchive={handleArchive}
        showArchive={true}
        title="Delete or Archive Training Recipient"
        itemName={recipientToDelete?.name}
        message={`What would you like to do with "${recipientToDelete?.name}"? Archive will hide it from the list but keep all data. Delete will permanently remove it.`}
        archiveLabel="Archive"
        deleteLabel="Delete Permanently"
      />

      {/* Removing a person from a project asks first */}
      <DeleteCard
        open={removeDialogOpen}
        onClose={() => setRemoveDialogOpen(false)}
        onDelete={handleRemoveParticipant}
        title="Remove Participant"
        message={`Are you sure you want to remove "${participantToRemove?.name}" from "${participantToRemove?.project.title}"? This also takes them out of its groups and sessions, with their attendance.`}
        deleteLabel="Remove"
      />
    </Page>
  );
};

TrainingRecipients.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default TrainingRecipients;