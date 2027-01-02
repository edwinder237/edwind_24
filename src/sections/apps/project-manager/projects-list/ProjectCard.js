import PropTypes from "prop-types";
import React, { useState, useEffect, useMemo, useCallback } from "react";
import NextLink from "next/link";
import { format, isValid } from "date-fns";
import axios from "utils/axios";
import { refusalText } from "utils/refusalText";
import useUser from "hooks/useUser";

// Redux
import { useDispatch } from "store";
import { updateProject, getProjects } from "store/reducers/project";
import { openSnackbar } from "store/reducers/snackbar";
import { deleteProject, archiveProject, restoreProject } from "store/commands";

// Material-UI
import {
  Box,
  Button,
  Chip,
  CardContent,
  Divider,
  Fade,
  Grid,
  Menu,
  MenuItem,
  Stack,
  Typography,
  CardMedia,
  Select,
  FormControl,
  Tooltip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Autocomplete,
  TextField,
  Avatar,
  ListItemIcon,
  ListItemText,
} from "@mui/material";
import { EditOutlined, CheckOutlined, CloseOutlined, DeleteOutlineOutlined as DeleteOutline, SwapHoriz, RestoreOutlined } from "@mui/icons-material";
import { MoreOutlined } from "@ant-design/icons";

// Project Components
import AlertProjectDelete from "./AlertProjectDelete";
import MainCard from "components/MainCard";
import IconButton from "components/@extended/IconButton";
import Loader from "components/Loader";
import { PROJECT_STATUS, PROJECT_STATUS_CONFIG, projectStatusOf } from "constants/index";
import { readProjectDay } from "utils/projectDays";

// ===================|| CONSTANTS ||=================== //
// Next.js 16 removed next/config. The app sets no base path, so the picture is at the site's root
const FALLBACK_IMAGE = '/assets/images/logos/edbahn-color-logo-bg.png';

// ===================|| UTILITY FUNCTIONS ||=================== //

/**
 * Parse project tags from various formats to standardized topic objects
 * @param {string|Array|Object} tags - Raw tags from project
 * @returns {Array} Standardized topic objects
 */
const parseProjectTopics = (tags) => {
  if (!tags) return [];

  try {
    const parsedTags = typeof tags === 'string' ? JSON.parse(tags) : tags;
    
    if (!Array.isArray(parsedTags)) return [];

    return parsedTags.map((tag, index) => {
      let title = 'Unknown';
      
      if (typeof tag === 'string') {
        title = tag;
      } else if (tag && typeof tag === 'object') {
        title = tag.title || tag.label || tag.name || tag.text;
        
        // Fallback: extract first string value from object
        if (!title || typeof title !== 'string') {
          const stringValues = Object.values(tag).filter(v => typeof v === 'string' && v.length > 0);
          title = stringValues[0] || JSON.stringify(tag);
        }
      } else {
        title = String(tag);
      }

      return {
        id: `tag-${index}`,
        title: String(title),
        color: '#1976d2',
        icon: '📝'
      };
    });
  } catch (error) {
    return [];
  }
};

/**
 * Clean and validate image URL
 * @param {string} imageUrl - Raw image URL
 * @returns {string} Clean URL or empty string if invalid
 */
const cleanImageUrl = (imageUrl) => {
  const raw = imageUrl?.trim();
  
  // Check for invalid or placeholder URLs
  const invalidPatterns = [
    'null',
    'undefined',
    'image_url',
    'placeholder',
    '/image_url.jpg',
    'image_url.jpg'
  ];
  
  if (!raw || invalidPatterns.some(pattern => raw.toLowerCase().includes(pattern))) {
    return '';
  }
  
  // Check if it's a valid URL or path
  if (!raw.startsWith('http') && !raw.startsWith('https') && !raw.startsWith('/') && !raw.startsWith('data:')) {
    return '';
  }
  
  return raw;
};

// ===================|| CUSTOM HOOKS ||=================== //

/**
 * Hook for managing status editing functionality
 * @param {Object} project - Project object
 * @returns {Object} Status editing state and handlers
 */
const useStatusEditor = (project, dispatch) => {
  const [isEditingStatus, setIsEditingStatus] = useState(false);
  const [statusValue, setStatusValue] = useState(project?.projectStatus || PROJECT_STATUS.IN_PROGRESS);

  useEffect(() => {
    setStatusValue(project?.projectStatus || PROJECT_STATUS.IN_PROGRESS);
  }, [project?.projectStatus]);

  const handleStartEdit = useCallback(() => {
    setIsEditingStatus(true);
    setStatusValue(project?.projectStatus || PROJECT_STATUS.IN_PROGRESS);
  }, [project?.projectStatus]);

  const handleCancelEdit = useCallback(() => {
    setIsEditingStatus(false);
    setStatusValue(project?.projectStatus || PROJECT_STATUS.IN_PROGRESS);
  }, [project?.projectStatus]);

  const handleSave = useCallback(async () => {
    if (statusValue === project?.projectStatus) {
      setIsEditingStatus(false);
      return;
    }

    // Redirect to archiveProject command for consistent behavior
    if (statusValue === 'archived') {
      setIsEditingStatus(false);
      dispatch(archiveProject({
        projectId: project.id,
        projectTitle: project.title,
        previousStatus: project.projectStatus
      }));
      return;
    }

    try {
      const result = await dispatch(updateProject({
        id: project.id,
        projectStatus: statusValue
      }));

      if (result.success) {
        setIsEditingStatus(false);
        dispatch(openSnackbar({
          open: true,
          message: 'Project status updated successfully',
          variant: 'alert',
          alert: { color: 'success' }
        }));
      } else {
        throw new Error(result.message);
      }
    } catch (error) {
      setStatusValue(project?.projectStatus || PROJECT_STATUS.IN_PROGRESS);
      dispatch(openSnackbar({
        open: true,
        message: error.message || 'Failed to update project status',
        variant: 'alert',
        alert: { color: 'error' }
      }));
    }
  }, [dispatch, project?.id, project?.title, project?.projectStatus, statusValue]);

  return {
    isEditingStatus,
    statusValue,
    setStatusValue,
    handleStartEdit,
    handleCancelEdit,
    handleSave
  };
};

/**
 * Hook for managing image loading with fallback
 * @param {string} imageUrl - Primary image URL
 * @returns {Object} Image state and handlers
 */
const useImageWithFallback = (imageUrl) => {
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [imageUrl]);

  const handleImageError = useCallback(() => {
    setImageError(true);
  }, []);

  const validUrl = cleanImageUrl(imageUrl);
  const isFallback = imageError || !validUrl;
  const finalImageUrl = isFallback ? FALLBACK_IMAGE : validUrl;

  return { finalImageUrl, handleImageError, isFallback };
};

// ===================|| COMPONENTS ||=================== //

/**
 * Status display component with edit functionality
 */
const StatusDisplay = ({ project, statusEditor }) => {
  const { isEditingStatus, statusValue, setStatusValue, handleStartEdit, handleCancelEdit, handleSave } = statusEditor;

  if (isEditingStatus) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        <FormControl size="small" sx={{ minWidth: 100 }}>
          <Select
            value={statusValue}
            onChange={(e) => setStatusValue(e.target.value)}
            displayEmpty
            size="small"
            sx={{ 
              '& .MuiSelect-select': { py: 0.5, fontSize: '0.75rem' },
              '& .MuiOutlinedInput-notchedOutline': {
                border: '1px solid',
                borderColor: 'primary.main'
              }
            }}
          >
            {PROJECT_STATUS_CONFIG.map((status) => (
              <MenuItem key={status.value} value={status.value}>
                <Chip
                  label={status.label}
                  color={status.color}
                  size="small"
                  variant="light"
                />
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <Tooltip title="Save changes">
          <IconButton size="small" onClick={handleSave} color="primary" sx={{ p: 0.5 }}>
            <CheckOutlined sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Cancel changes">
          <IconButton size="small" onClick={handleCancelEdit} color="secondary" sx={{ p: 0.5 }}>
            <CloseOutlined sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      </Box>
    );
  }

  const statusConfig = PROJECT_STATUS_CONFIG.find(({ value }) => value === projectStatusOf(project?.projectStatus));
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
      <Chip 
        label={statusConfig.label.toUpperCase()} 
        color={statusConfig.color} 
        variant="light" 
        size="small" 
      />
      <Tooltip title="Edit project status">
        <IconButton 
          size="small" 
          onClick={handleStartEdit}
          color="primary"
          sx={{ p: 0.5, opacity: 0.7, '&:hover': { opacity: 1 } }}
        >
          <EditOutlined sx={{ fontSize: 14 }} />
        </IconButton>
      </Tooltip>
    </Box>
  );
};

/**
 * Training recipient display component
 */
const TrainingRecipientDisplay = ({ trainingRecipient }) => {
  if (!trainingRecipient) return null;

  return (
    <Box sx={{ 
      bgcolor: 'primary.50', 
      borderRadius: '6px', 
      px: 1, 
      py: 0.5
    }}>
      <Stack direction="row" spacing={0.5} sx={{
        alignItems: "center"
      }}>
        <Typography
          variant="caption"
          sx={{
            color: "primary.600",
            fontWeight: 700,
            fontSize: '0.65rem',
            letterSpacing: '0.5px',
            textTransform: 'uppercase'
          }}
        >
          For
        </Typography>
        <Typography
          variant="body2"
          sx={{
            color: "primary.800",
            fontWeight: 600,
            fontSize: '0.8rem'
          }}
        >
          {trainingRecipient.name}
        </Typography>
      </Stack>
    </Box>
  );
};

/**
 * Timeline display component
 */
const TimelineDisplay = ({ formattedDates }) => {
  return (
    <Box>
      <Typography
        variant="caption"
        sx={{
          color: "text.secondary",
          fontWeight: 600,
          fontSize: '0.6rem',
          letterSpacing: '0.2px',
          textTransform: 'uppercase',
          mb: 0.25,
          display: 'block',
          opacity: 0.7
        }}
      >
        Timeline
      </Typography>
      <Typography
        variant="caption"
        sx={{
          fontSize: '0.7rem',
          color: 'text.secondary',
          fontWeight: 400,
          opacity: 0.8
        }}
      >
        {formattedDates.start || 'Start not set'} - {formattedDates.end || 'End not set'}
      </Typography>
    </Box>
  );
};

/**
 * Topics display component
 */
const TopicsDisplay = ({ topics }) => {
  if (!topics || topics.length === 0) return null;

  return (
    <Box>
      <Typography
        variant="caption"
        sx={{
          color: "text.secondary",
          fontWeight: 700,
          fontSize: '0.65rem',
          letterSpacing: '0.3px',
          textTransform: 'uppercase',
          mb: 0.5,
          display: 'block'
        }}
      >
        Topics
      </Typography>
      <Stack
        direction="row"
        spacing={0.5}
        sx={{
          flexWrap: "wrap",
          alignItems: "center"
        }}>
        {topics.slice(0, 2).map((topic) => (
          <Chip
            key={topic.id}
            label={String(topic.title || '')}
            size="small"
            variant="outlined"
            sx={{ 
              fontSize: '0.65rem', 
              height: 20,
              borderRadius: 0,
              borderColor: topic.color || 'primary.main',
              color: topic.color || 'primary.main',
              bgcolor: `${topic.color}10` || 'primary.lighter',
              '&:hover': {
                bgcolor: `${topic.color}20` || 'primary.light'
              }
            }}
          />
        ))}
        {topics.length > 2 && (
          <Typography
            variant="caption"
            sx={{
              color: "text.secondary",
              fontSize: '0.65rem',
              fontWeight: 500,
              bgcolor: 'grey.100',
              px: 0.5,
              py: 0.25,
              borderRadius: '4px'
            }}
          >
            +{topics.length - 2}
          </Typography>
        )}
      </Stack>
    </Box>
  );
};

// ===================|| MAIN COMPONENT ||=================== //

const ProjectCard = ({ Project, projectId }) => {
  const dispatch = useDispatch();
  const { user } = useUser();

  // Check if user can open projects
  const canOpenProject = useMemo(() => {
    const permissions = user?.permissions || [];
    const isAdmin = user?.role?.toLowerCase() === 'admin';
    if (isAdmin) return true;
    return permissions.includes('projects:open') || permissions.includes('*:*') || permissions.includes('projects:*');
  }, [user?.permissions, user?.role]);

  // Local state
  const [openAlert, setOpenAlert] = useState(false);
  const [anchorEl, setAnchorEl] = useState(null);
  const [projectTopics, setProjectTopics] = useState([]);

  // Reassign dialog state
  const [reassignDialogOpen, setReassignDialogOpen] = useState(false);
  const [orgUsers, setOrgUsers] = useState([]);
  const [selectedUser, setSelectedUser] = useState(null);
  const [isReassigning, setIsReassigning] = useState(false);

  // Custom hooks
  const statusEditor = useStatusEditor(Project, dispatch);
  
  // Use training recipient image if available, fallback to project background image
  const imageUrl = Project?.training_recipient?.img || Project?.backgroundImg;
  const { finalImageUrl, handleImageError, isFallback } = useImageWithFallback(imageUrl);

  // Parse project topics when tags change
  useEffect(() => {
    setProjectTopics(parseProjectTopics(Project?.tags));
  }, [Project?.tags]);

  // Memoized computed values
  const formattedDates = useMemo(() => {
    if (!Project) return {};
    
    const print = (date, formatString) => (isValid(date) ? format(date, formatString) : "");

    // Get dates from project_settings first, fallback to project directly
    const settings = Project.project_settings;
    const startDate = readProjectDay(settings?.startDate || Project.startDate, settings?.timezone);
    const endDate = readProjectDay(settings?.endDate || Project.endDate, settings?.timezone);

    return {
      creation: print(new Date(Project.createdAt || NaN), "dd/MM/yyyy HH:mm"),
      start: print(startDate, "MMM dd, yyyy"),
      end: print(endDate, "MMM dd, yyyy")
    };
  }, [Project?.createdAt, Project?.startDate, Project?.endDate, Project?.project_settings?.startDate, Project?.project_settings?.endDate, Project?.project_settings?.timezone]);

  const publishChip = useMemo(() => {
    return Project?.published === false ? 
      <Chip label="PRIVATE" variant="outlined" size="small" /> : null;
  }, [Project?.published]);

  const mainInstructor = useMemo(() => {
    return Project?.project_instructors?.find(pi => pi.role === 'main')?.instructor || 
           Project?.project_instructors?.[0]?.instructor;
  }, [Project?.project_instructors]);

  // Event handlers
  const handleMenuClick = useCallback((event) => setAnchorEl(event.currentTarget), []);
  const handleMenuClose = useCallback(() => setAnchorEl(null), []);

  const isAdmin = user?.role?.toLowerCase() === 'admin';

  const handleAlertClose = useCallback((action) => {
    setOpenAlert(false);
    handleMenuClose();
    if (!Project?.id) return;

    if (action === 'archive') {
      dispatch(archiveProject({
        projectId: Project.id,
        projectTitle: Project.title,
        previousStatus: Project.projectStatus
      }));
    } else if (action === 'delete') {
      dispatch(deleteProject({
        projectId: Project.id,
        projectTitle: Project.title
      }));
    }
  }, [handleMenuClose, Project?.id, Project?.title, Project?.projectStatus, dispatch]);

  const handleRestore = useCallback(() => {
    handleMenuClose();
    if (!Project?.id) return;
    dispatch(restoreProject({
      projectId: Project.id,
      projectTitle: Project.title,
      restoreToStatus: 'planning'
    }));
  }, [handleMenuClose, Project?.id, Project?.title, dispatch]);

  // Reassign handlers
  const handleOpenReassignDialog = useCallback(async () => {
    handleMenuClose();
    setReassignDialogOpen(true);

    // Fetch organization users
    try {
      const response = await axios.get('/api/organization/users');
      if (response.data?.success && response.data?.users) {
        // Filter out current owner (CreatedBy is the foreign key, user.id is the actual user ID)
        const currentOwnerId = Project?.user?.id || Project?.CreatedBy;
        const filteredUsers = response.data.users.filter(u => u.id !== currentOwnerId);
        setOrgUsers(filteredUsers);
      }
    } catch (err) {
      console.error('Error fetching organization users:', err);
      dispatch(openSnackbar({
        open: true,
        message: 'Failed to load users',
        variant: 'alert',
        alert: { color: 'error' }
      }));
    }
  }, [handleMenuClose, Project?.user?.id, Project?.CreatedBy, dispatch]);

  const handleCloseReassignDialog = useCallback(() => {
    setReassignDialogOpen(false);
    setSelectedUser(null);
  }, []);

  const handleReassignProject = useCallback(async () => {
    if (!selectedUser || !Project?.id) return;

    setIsReassigning(true);
    try {
      const response = await axios.post('/api/projects/reassign', {
        projectId: Project.id,
        newUserId: selectedUser.id
      });

      if (response.data?.success) {
        dispatch(openSnackbar({
          open: true,
          message: `Project reassigned to ${selectedUser.name}`,
          variant: 'alert',
          alert: { color: 'success' }
        }));
        handleCloseReassignDialog();
        // Force refresh projects list to get updated user data
        dispatch(getProjects(true));
      } else {
        throw new Error(response.data?.message || 'Failed to reassign project');
      }
    } catch (err) {
      console.error('Error reassigning project:', err);
      dispatch(openSnackbar({
        open: true,
        message: refusalText(err, 'Failed to reassign project'),
        variant: 'alert',
        alert: { color: 'error' }
      }));
    } finally {
      setIsReassigning(false);
    }
  }, [selectedUser, Project?.id, dispatch, handleCloseReassignDialog]);

  // Loading state
  if (!Project) {
    return <Loader />;
  }

  return (
    <>
      <MainCard
        content={false}
        sx={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          opacity: Project?.projectStatus === 'archived' ? 0.6 : 1,
          "&:hover": {
            transform: "scale3d(1.02, 1.02, 1)",
            transition: "all .4s ease-in-out",
          },
        }}
      >
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          {/* Header Row */}
          <Box
            sx={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              px: 2.5,
              py: 1.5,
            }}
          >
            <StatusDisplay project={Project} statusEditor={statusEditor} />
            {publishChip}

            <IconButton
              aria-label="project menu"
              color="secondary"
              onClick={handleMenuClick}
              size="small"
            >
              <MoreOutlined style={{ fontSize: "1.15rem" }} />
            </IconButton>

            <Menu
              anchorEl={anchorEl}
              open={Boolean(anchorEl)}
              onClose={handleMenuClose}
              anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
              transformOrigin={{ vertical: "top", horizontal: "right" }}
              slots={{
                transition: Fade
              }}
            >
              <MenuItem onClick={handleOpenReassignDialog}>
                <ListItemIcon>
                  <SwapHoriz fontSize="small" />
                </ListItemIcon>
                <ListItemText>Reassign</ListItemText>
              </MenuItem>
              {Project?.projectStatus === 'archived' && (
                <MenuItem onClick={handleRestore}>
                  <ListItemIcon>
                    <RestoreOutlined fontSize="small" color="success" />
                  </ListItemIcon>
                  <ListItemText>Restore</ListItemText>
                </MenuItem>
              )}
              <MenuItem onClick={() => setOpenAlert(true)}>
                <ListItemIcon>
                  <DeleteOutline fontSize="small" color="error" />
                </ListItemIcon>
                <ListItemText>Remove</ListItemText>
              </MenuItem>
            </Menu>
          </Box>

          {/* Image */}
          <Box sx={{ width: '100%' }}>
            <CardMedia
              component="img"
              image={finalImageUrl}
              onError={handleImageError}
              sx={{
                cursor: "pointer",
                height: 130,
                textDecoration: "none",
                opacity: 1,
                objectFit: isFallback ? 'contain' : 'cover',
                bgcolor: isFallback ? '#0083fd' : 'transparent'
              }}
            />
          </Box>

          <CardContent sx={{ p: 2, px: 2.5, flex: 1 }}>
            <Stack spacing={1.5}>
              {/* Project Title & Training Recipient */}
              <Stack spacing={0.75}>
                <Typography
                  variant="h6"
                  sx={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    fontWeight: 600,
                    fontSize: '1.1rem',
                    lineHeight: 1.3,
                    color: 'text.primary'
                  }}
                >
                  {Project.title}
                </Typography>
                
                <TrainingRecipientDisplay trainingRecipient={Project.training_recipient} />
              </Stack>

              {/* Refined Details in Two Columns */}
              <Grid
                container
                sx={{
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  width: '100%'
                }}>
                {/* Left Column */}
                <Grid size="auto">
                  <Stack spacing={1}>
                    {/* Lead by */}
                    <Box>
                      <Typography
                        variant="caption"
                        sx={{
                          color: "text.secondary",
                          fontWeight: 700,
                          fontSize: '0.65rem',
                          letterSpacing: '0.3px',
                          textTransform: 'uppercase',
                          mb: 0.5,
                          display: 'block'
                        }}
                      >
                        Lead by
                      </Typography>
                      <Typography
                        variant="body2"
                        sx={{
                          color: "text.primary",
                          fontSize: '0.8rem',
                          fontWeight: 500
                        }}
                      >
                        {mainInstructor ? `${mainInstructor.firstName} ${mainInstructor.lastName}` : 'Unassigned'}
                      </Typography>
                    </Box>

                    <TimelineDisplay formattedDates={formattedDates} />
                  </Stack>
                </Grid>

                {/* Right Column */}
                <Grid size="auto">
                  <TopicsDisplay topics={projectTopics} />
                </Grid>
              </Grid>
            </Stack>
          </CardContent>
        </Box>

        <Divider />
        <Stack
          direction="row"
          className="hideforPDf"
          spacing={1}
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mt: "auto",
            mb: 0,
            pt: 2,
            px: 2.5,
            pb: 2
          }}>
          <Stack spacing={0.5}>
            {Project?.sub_organization?.organization?.title && (
              <Stack direction="row" spacing={0.5} sx={{
                alignItems: "center"
              }}>
                <Typography
                  variant="caption"
                  sx={{
                    fontSize: '0.65rem',
                    color: 'text.secondary',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.3px'
                  }}
                >
                  Org:
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    fontSize: '0.7rem',
                    color: 'primary.main',
                    fontWeight: 500
                  }}
                >
                  {Project.sub_organization.organization.title}
                </Typography>
              </Stack>
            )}
            {Project?.sub_organization?.title && (
              <Stack direction="row" spacing={0.5} sx={{
                alignItems: "center"
              }}>
                <Typography
                  variant="caption"
                  sx={{
                    fontSize: '0.65rem',
                    color: 'text.secondary',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.3px'
                  }}
                >
                  Sub-Org:
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    fontSize: '0.7rem',
                    color: 'secondary.main',
                    fontWeight: 500
                  }}
                >
                  {Project.sub_organization.title}
                </Typography>
              </Stack>
            )}
            <Typography
              variant="caption"
              sx={{
                fontSize: '0.7rem',
                color: 'text.secondary',
                fontWeight: 400,
                opacity: 0.8
              }}
            >
              Created: {formattedDates.creation}  by: {Project?.user?.name}
            </Typography>
          </Stack>
          {canOpenProject && Project?.projectStatus !== 'archived' && (
            <Stack direction="row" spacing={1}>
              <NextLink href={`/projects/${projectId}`} passHref>
                <Button variant="contained" size="small">
                  Open
                </Button>
              </NextLink>
            </Stack>
          )}
        </Stack>
      </MainCard>

      <AlertProjectDelete
        title={Project.title}
        open={openAlert}
        handleClose={handleAlertClose}
        isAdmin={isAdmin}
      />

      {/* Reassign Project Dialog */}
      <Dialog
        open={reassignDialogOpen}
        onClose={handleCloseReassignDialog}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <SwapHoriz color="primary" />
            <Typography variant="h6">Reassign Project</Typography>
          </Stack>
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" sx={{
              color: "text.secondary"
            }}>
              Transfer ownership of <strong>{Project.title}</strong> to another user in your organization.
            </Typography>
            <Box>
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  mb: 0.5,
                  display: 'block'
                }}>
                Current Owner
              </Typography>
              <Stack direction="row" spacing={1} sx={{
                alignItems: "center"
              }}>
                <Avatar sx={{ width: 24, height: 24, fontSize: '0.75rem' }}>
                  {Project?.user?.name?.charAt(0) || '?'}
                </Avatar>
                <Typography variant="body2">{Project?.user?.name || 'Unknown'}</Typography>
              </Stack>
            </Box>
            <Autocomplete
              options={orgUsers}
              getOptionLabel={(option) => option.name || option.email || ''}
              value={selectedUser}
              onChange={(_, newValue) => setSelectedUser(newValue)}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="New Owner"
                  placeholder="Select a user"
                  size="small"
                />
              )}
              renderOption={(props, option, { index }) => (
                <React.Fragment key={option.id}>
                  {index > 0 && <Divider />}
                  <Box component="li" {...props}>
                    <Stack direction="row" spacing={1.5} sx={{
                      alignItems: "center"
                    }}>
                      <Avatar sx={{ width: 28, height: 28, fontSize: '0.8rem' }}>
                        {option.name?.charAt(0) || '?'}
                      </Avatar>
                      <Box sx={{ flex: 1 }}>
                        <Stack direction="row" spacing={1} sx={{
                          alignItems: "center"
                        }}>
                          <Typography variant="body2">{option.name}</Typography>
                          {option.role && (
                            <Chip label={option.role} size="small" variant="outlined" sx={{ height: 18, fontSize: '0.65rem' }} />
                          )}
                        </Stack>
                        <Typography variant="caption" sx={{
                          color: "text.secondary"
                        }}>
                          {option.email}
                        </Typography>
                        {option.subOrganization && (
                          <Typography
                            variant="caption"
                            sx={{
                              color: "text.secondary",
                              display: "block"
                            }}>
                            {option.subOrganization}
                          </Typography>
                        )}
                      </Box>
                    </Stack>
                  </Box>
                </React.Fragment>
              )}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={handleCloseReassignDialog} disabled={isReassigning}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleReassignProject}
            disabled={!selectedUser || isReassigning}
            startIcon={<SwapHoriz />}
          >
            {isReassigning ? 'Reassigning...' : 'Reassign'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

ProjectCard.propTypes = {
  Project: PropTypes.object.isRequired,
  projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
};

export default ProjectCard;