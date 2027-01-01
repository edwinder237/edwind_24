import { useMemo, useState, useEffect, Fragment } from "react";
import { useDispatch, useSelector } from "store";
import { getProjects } from "store/reducers/project";
import { motion, AnimatePresence } from "framer-motion";
import useUser from "hooks/useUser";
import axios from "utils/axios";

// material-ui
import {
  Grid,
  Stack,
  useMediaQuery,
  Button,
  FormControl,
  Select,
  MenuItem,
  Box,
  Dialog,
  Slide,
  Pagination,
  Typography,
  Alert,
  CircularProgress,
  Paper,
  Chip,
  InputLabel,
  OutlinedInput,
  Autocomplete,
  TextField,
  Divider,
  IconButton,
  Collapse,
  Tooltip,
  Switch,
  FormControlLabel,
} from "@mui/material";

// project import
import Loader from "components/Loader";
import { PopupTransition } from "components/@extended/Transitions";
import { EmptyUserCard, ProjectsListSkeleton } from "components/cards/skeleton";
import ProjectCard from "./ProjectCard";
import AddProject from "./AddProject";
import DateRangeFilterButton from "components/DateRangeFilter";

import { GlobalFilter } from "utils/react-table";
import { readDay } from "utils/days";
import usePagination from "hooks/usePagination";
import { PROJECT_STATUS_CONFIG } from "constants/index";

// assets
import { PlusOutlined, ReloadOutlined, FilterOutlined, ClearOutlined, UpOutlined, DownOutlined, SortAscendingOutlined, SortDescendingOutlined } from "@ant-design/icons";
import AddButton from "../../../../components/StyledButtons";

// ==============================|| PROJECTS - CARDS ||============================== //

const allColumns = [
  {
    id: 1,
    header: "Creation Date",
  },
  {
    id: 2,
    header: "Title",
  },
  {
    id: 3,
    header: "Start Date",
  },
  {
    id: 4,
    header: "End Date",
  },
];

const ProjectsList = () => {
  // Optimized selector - only get what the project list page needs
  const { projects, isAdding, error, loading: reduxLoading } = useSelector((state) => ({
    projects: state.projects.projects,
    isAdding: state.projects.isAdding,
    error: state.projects.error,
    loading: state.projects.loading
  }));
  const dispatch = useDispatch();
  const [localError, setLocalError] = useState(null);
  // Track if initial load has completed (to avoid showing empty state before data loads)
  const [initialLoadComplete, setInitialLoadComplete] = useState(false);

  // Get current user for role-based filtering
  const { user } = useUser();
  const isAdmin = user?.role?.toLowerCase() === 'admin';

  // Check if user can create projects (has projects:create permission or is admin)
  const canCreateProjects = useMemo(() => {
    if (isAdmin) return true;
    const permissions = user?.permissions || [];
    return permissions.includes('projects:create') || permissions.includes('*:*') || permissions.includes('projects:*');
  }, [user?.permissions, isAdmin]);

  // Organization users for admin filter
  const [orgUsers, setOrgUsers] = useState([]);

  const fetchProjects = async (forceRefresh = false) => {
    try {
      setLocalError(null);
      await dispatch(getProjects(forceRefresh));
    } catch (err) {
      setLocalError('Failed to load projects. Please try again.');
      console.error('Error fetching projects:', err);
    }
  };

  // Load projects on component mount
  useEffect(() => {
    let isMounted = true;

    const loadProjects = async () => {
      if (isMounted) {
        await fetchProjects();
        if (isMounted) {
          setInitialLoadComplete(true);
        }
      }
    };

    loadProjects();

    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only run on mount, not when isAdding changes

  // Fetch organization users for admin user filter
  useEffect(() => {
    const fetchOrgUsers = async () => {
      if (!isAdmin) return;

      try {
        const response = await axios.get('/api/organization/users');
        if (response.data?.success && response.data?.users) {
          setOrgUsers(response.data.users);
        }
      } catch (err) {
        console.error('Error fetching organization users:', err);
      }
    };

    fetchOrgUsers();
  }, [isAdmin]);

  const matchDownSM = useMediaQuery((theme) => theme.breakpoints.down("sm"));
  const matchDownLG = useMediaQuery((theme) => theme.breakpoints.down("lg"));

  const [sortBy, setSortBy] = useState("Creation Date");
  const [sortOrder, setSortOrder] = useState("desc");
  const [globalFilter, setGlobalFilter] = useState("");
  const [add, setAdd] = useState(false);
  const [formHasChanges, setFormHasChanges] = useState(false);
  const [triggerCloseConfirmation, setTriggerCloseConfirmation] = useState(false);
  const [project, setProject] = useState(null);
  const [userCard, setUserCard] = useState([]);
  const [page, setPage] = useState(1);

  // Filter states - collapsed by default on all screen sizes
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState([]);
  const [typeFilter, setTypeFilter] = useState([]);
  const [trainingRecipientFilter, setTrainingRecipientFilter] = useState([]);
  const [userFilter, setUserFilter] = useState([]);
  const [tagFilter, setTagFilter] = useState([]);
  const [organizationFilter, setOrganizationFilter] = useState([]);
  const [subOrganizationFilter, setSubOrganizationFilter] = useState([]);
  const [dateRange, setDateRange] = useState({ start: null, end: null });
  const [hideCompleted, setHideCompleted] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const handleChange = (event) => {
    setSortBy(event.target.value);
  };
  const handleAdd = () => {
    setAdd(!add);
    if (project && !add) setProject(null);
    // Reset form state when dialog closes
    if (add) {
      setFormHasChanges(false);
    }
  };

  // Handle dialog close attempt (backdrop click or escape)
  // This triggers AddProject's confirmation dialog if there are changes
  const handleDialogClose = (event, reason) => {
    // If form has changes, trigger the confirmation dialog in AddProject
    if (formHasChanges) {
      setTriggerCloseConfirmation(true);
    } else {
      handleAdd();
    }
  };

  // Reset the trigger after AddProject handles it
  const resetCloseConfirmationTrigger = () => {
    setTriggerCloseConfirmation(false);
  };

  // Callback for AddProject to report form changes
  const handleFormStateChange = (hasChanges) => {
    setFormHasChanges(hasChanges);
  };

  // Filter helpers
  const clearAllFilters = () => {
    setStatusFilter([]);
    setTypeFilter([]);
    setTrainingRecipientFilter([]);
    setUserFilter([]);
    setTagFilter([]);
    setOrganizationFilter([]);
    setSubOrganizationFilter([]);
    setDateRange({ start: null, end: null });
    setHideCompleted(true);
    setShowArchived(false);
    setGlobalFilter("");
  };

  const getActiveFilterCount = () => {
    let count = 0;
    if (statusFilter.length > 0) count++;
    if (typeFilter.length > 0) count++;
    if (trainingRecipientFilter.length > 0) count++;
    if (userFilter.length > 0) count++;
    if (tagFilter.length > 0) count++;
    if (organizationFilter.length > 0) count++;
    if (subOrganizationFilter.length > 0) count++;
    if (dateRange.start || dateRange.end) count++;
    if (globalFilter) count++;
    return count;
  };

  // Get unique values for filter options
  const getUniqueValues = (key) => {
    if (!isValidProjectsArray) return [];

    // For user filter: if admin, show all organization users
    if (key === 'user') {
      if (isAdmin && orgUsers.length > 0) {
        // Return all organization users' names
        return orgUsers.map(u => u.name).filter(Boolean);
      }
      // Non-admin: only show users from existing projects
      const values = projects.map(project => project.user?.name).filter(Boolean);
      return [...new Set(values)];
    }

    const values = projects.map(project => {
      if (key === 'training_recipient') {
        return project.training_recipient?.name;
      }
      if (key === 'organization') {
        return project.sub_organization?.organization?.title;
      }
      if (key === 'sub_organization') {
        return project.sub_organization?.title;
      }
      if (key === 'tags') {
        const tags = project.tags && (Array.isArray(project.tags) ? project.tags : JSON.parse(project.tags));
        return tags || [];
      }
      return project[key];
    }).filter(Boolean);

    if (key === 'tags') {
      return [...new Set(values.flat().map(tag => tag.label || tag))];
    }
    return [...new Set(values)];
  };

  // Detect if we have an error state
  const hasError = localError || 
    (typeof error === 'string' ? error : null) || 
    (projects && typeof projects === 'object' && projects.error && typeof projects.error === 'string' ? projects.error : null);
  
  // Use Redux loading state
  const loading = reduxLoading;
  
  // Validate projects data
  const isValidProjectsArray = Array.isArray(projects) && projects.every(project => 
    project && typeof project === 'object' && !project.error && typeof project.title === 'string'
  );

  // Enhanced search and filter
  useEffect(() => {
    if (hasError || !isValidProjectsArray) {
      setUserCard([]);
      return;
    }

    let filteredData = projects || [];

    // Apply filters
    filteredData = filteredData.filter((project) => {
      // Global search filter
      if (globalFilter) {
        const searchTerm = globalFilter.toLowerCase();
        const matchesTitle = project.title?.toLowerCase().includes(searchTerm);
        const matchesSummary = project.summary?.toLowerCase().includes(searchTerm);
        const matchesRecipient = project.training_recipient?.name?.toLowerCase().includes(searchTerm);
        if (!matchesTitle && !matchesSummary && !matchesRecipient) return false;
      }

      // Status filter
      if (statusFilter.length > 0 && !statusFilter.includes(project.projectStatus)) {
        return false;
      }

      // Hide completed projects
      if (hideCompleted && project.projectStatus === 'completed') {
        return false;
      }

      // Hide archived projects unless explicitly shown
      if (!showArchived && project.projectStatus === 'archived') {
        return false;
      }

      // Type filter
      if (typeFilter.length > 0 && !typeFilter.includes(project.projectType)) {
        return false;
      }

      // Training recipient filter
      if (trainingRecipientFilter.length > 0) {
        const recipientName = project.training_recipient?.name;
        if (!recipientName || !trainingRecipientFilter.includes(recipientName)) {
          return false;
        }
      }

      // User filter (project creator)
      if (userFilter.length > 0) {
        const userName = project.user?.name;
        if (!userName || !userFilter.includes(userName)) {
          return false;
        }
      }

      // Tag filter
      if (tagFilter.length > 0) {
        const projectTags = project.tags && (Array.isArray(project.tags) ? project.tags : JSON.parse(project.tags));
        const projectTagLabels = projectTags?.map(tag => tag.label || tag) || [];
        const hasMatchingTag = tagFilter.some(filterTag => projectTagLabels.includes(filterTag));
        if (!hasMatchingTag) return false;
      }

      // Organization filter
      if (organizationFilter.length > 0) {
        const organizationName = project.sub_organization?.organization?.title;
        if (!organizationName || !organizationFilter.includes(organizationName)) {
          return false;
        }
      }

      // Sub-Organization filter
      if (subOrganizationFilter.length > 0) {
        const subOrganizationName = project.sub_organization?.title;
        if (!subOrganizationName || !subOrganizationFilter.includes(subOrganizationName)) {
          return false;
        }
      }

      // Date range filter
      if (dateRange.start || dateRange.end) {
        // Get dates from project_settings first, fallback to project directly
        const projectStartDate = project.project_settings?.startDate || project.startDate;
        const projectEndDate = project.project_settings?.endDate || project.endDate;
        
        // If project has dates, check if they fall within the filter range
        if (projectStartDate || projectEndDate) {
          const projectStart = projectStartDate ? readDay(projectStartDate) : null;
          const projectEnd = projectEndDate ? readDay(projectEndDate) : null;
          
          // For projects with dates, check if they fall within the filter range
          // We check if ANY part of the project overlaps with the filter range
          if (dateRange.start && dateRange.end) {
            const filterStart = new Date(dateRange.start);
            const filterEnd = new Date(dateRange.end);
            
            // Check for overlap: project must start before filter ends AND end after filter starts
            if (projectStart && projectStart > filterEnd) return false;
            if (projectEnd && projectEnd < filterStart) return false;
          } else if (dateRange.start) {
            const filterStart = new Date(dateRange.start);
            // Project must end after or on the filter start date
            if (projectEnd && projectEnd < filterStart) return false;
          } else if (dateRange.end) {
            const filterEnd = new Date(dateRange.end);
            // Project must start before or on the filter end date
            if (projectStart && projectStart > filterEnd) return false;
          }
        }
        // Note: Projects without dates are included when date filter is active
        // Change to 'return false' if you want to exclude projects without dates
      }

      return true;
    });

    // Apply sorting
    const dir = sortOrder === 'asc' ? 1 : -1;
    const sortedData = [...filteredData].sort((a, b) => {
      switch (sortBy) {
        case 'Title':
          return dir * (a.title || '').localeCompare(b.title || '');

        case 'Start Date': {
          const aStartDate = a.project_settings?.startDate || a.startDate;
          const bStartDate = b.project_settings?.startDate || b.startDate;

          if (!aStartDate && !bStartDate) return 0;
          if (!aStartDate) return 1;
          if (!bStartDate) return -1;

          const dateA = readDay(aStartDate);
          const dateB = readDay(bStartDate);

          if (isNaN(dateA.getTime()) && isNaN(dateB.getTime())) return 0;
          if (isNaN(dateA.getTime())) return 1;
          if (isNaN(dateB.getTime())) return -1;

          return dir * (dateA - dateB);
        }

        case 'End Date': {
          const aEndDate = a.project_settings?.endDate || a.endDate;
          const bEndDate = b.project_settings?.endDate || b.endDate;

          if (!aEndDate && !bEndDate) return 0;
          if (!aEndDate) return 1;
          if (!bEndDate) return -1;

          const endDateA = readDay(aEndDate);
          const endDateB = readDay(bEndDate);

          if (isNaN(endDateA.getTime()) && isNaN(endDateB.getTime())) return 0;
          if (isNaN(endDateA.getTime())) return 1;
          if (isNaN(endDateB.getTime())) return -1;

          return dir * (endDateA - endDateB);
        }

        case 'Creation Date':
        default:
          return dir * (new Date(a.createdAt) - new Date(b.createdAt));
      }
    });


    setUserCard(sortedData);
    setPage(1); // Reset to first page when filters change
  }, [
    globalFilter,
    statusFilter,
    typeFilter,
    trainingRecipientFilter,
    userFilter,
    tagFilter,
    organizationFilter,
    subOrganizationFilter,
    dateRange,
    hideCompleted,
    showArchived,
    sortBy,
    sortOrder,
    projects,
    hasError,
    isValidProjectsArray
  ]);

  const PER_PAGE = 9;

  const count = Math.ceil(userCard.length / PER_PAGE);
  const _DATA = usePagination(userCard, PER_PAGE);

  const handleChangePage = (e, p) => {
    setPage(p);
    _DATA.jump(p);
  };
  // Replace with your authentication logic
  const mockAuthData = {
    user: { name: 'John Doe' },
    sub_organization_Id: 'default-org'
  };

  // Error Display Component
  const ErrorDisplay = () => (
    <Grid item xs={12}>
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Alert 
          severity="error" 
          sx={{ mb: 3, display: 'inline-flex', alignItems: 'center' }}
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => fetchProjects(true)}
              startIcon={loading ? <CircularProgress size={16} color="inherit" /> : <ReloadOutlined />}
              disabled={loading}
            >
              {loading ? 'Retrying...' : 'Retry'}
            </Button>
          }
        >
          {localError || 
           (typeof error === 'string' ? error : null) || 
           'Failed to load projects. Please try again.'}
        </Alert>
      </Box>
    </Grid>
  );

  // Loading Display Component
  const LoadingDisplay = () => (
    <ProjectsListSkeleton itemCount={6} />
  );

  return (
    <Fragment>
      {/* Main Filter Bar */}
      <Paper elevation={0} sx={{ p: matchDownSM ? 2 : 3, mb: matchDownSM ? 2 : 3, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        <Stack spacing={matchDownSM ? 2 : (showFilters ? 3 : 1.5)}>
          {/* Header Row: Search, Filters, Sort, and Add */}
          <Stack
            direction="column"
            spacing={matchDownSM ? 1.5 : 2}
            sx={{
              flexWrap: 'nowrap'
            }}
          >
            {/* Top Row: Search with Filter button on mobile, shared with controls on desktop */}
            <Stack
              direction="row"
              spacing={matchDownSM ? 1 : 2}
              justifyContent="space-between"
              alignItems="center"
            >
              {/* Search */}
              <Box sx={{
                flex: '1 1 auto',
                minWidth: 0,
                maxWidth: matchDownSM ? '100%' : '50%'
              }}>
                <GlobalFilter
                  preGlobalFilteredRows={userCard || []}
                  globalFilter={globalFilter}
                  setGlobalFilter={setGlobalFilter}
                />
              </Box>

              {/* Mobile: Project count + Filter icon */}
              {matchDownSM && (
                <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
                  <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500, whiteSpace: 'nowrap' }}>
                    {userCard.length}{getActiveFilterCount() > 0 ? `/${projects?.length || 0}` : ''} projects
                  </Typography>
                  {!showFilters && (
                    <IconButton
                      onClick={() => setShowFilters(true)}
                      size="small"
                      sx={{
                        border: '1px solid',
                        borderColor: 'divider',
                        borderRadius: 1,
                        p: 1,
                        position: 'relative'
                      }}
                    >
                      <FilterOutlined />
                      {getActiveFilterCount() > 0 && (
                        <Chip
                          label={getActiveFilterCount()}
                          size="small"
                          color="primary"
                          sx={{
                            position: 'absolute',
                            top: -8,
                            right: -8,
                            height: 18,
                            minWidth: 18,
                            fontSize: '0.65rem',
                            '& .MuiChip-label': { px: 0.5 }
                          }}
                        />
                      )}
                    </IconButton>
                  )}
                </Stack>
              )}

              {/* Desktop: Filters and Sort inline */}
              {!matchDownSM && (
                <Stack
                  direction="row"
                  spacing={1.5}
                  alignItems="center"
                  sx={{ flexShrink: 0 }}
                >
                  {!showFilters && (
                    <Button
                      variant="outlined"
                      startIcon={<DownOutlined />}
                      onClick={() => setShowFilters(true)}
                      size="medium"
                      sx={{
                        textTransform: 'none',
                        fontWeight: 500,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      Filters
                      {getActiveFilterCount() > 0 && (
                        <Chip
                          label={getActiveFilterCount()}
                          size="small"
                          color="primary"
                          sx={{ ml: 1, height: 20, fontSize: '0.7rem' }}
                        />
                      )}
                    </Button>
                  )}

                  <FormControl sx={{ minWidth: 150, maxWidth: 180 }}>
                    <Select
                      value={sortBy}
                      onChange={handleChange}
                      displayEmpty
                      size="medium"
                      renderValue={(selected) => (
                        <Typography variant="body2" sx={{ fontWeight: 500 }}>
                          {selected ? `Sort: ${selected}` : "Sort By"}
                        </Typography>
                      )}
                    >
                      {allColumns.map((column) => (
                        <MenuItem key={column.id} value={column.header}>
                          {column.header}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>

                  <Tooltip title={sortOrder === 'asc' ? 'Ascending' : 'Descending'}>
                    <IconButton
                      onClick={() => setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')}
                      size="small"
                      sx={{
                        border: '1px solid',
                        borderColor: 'divider',
                        borderRadius: 1,
                        p: 1
                      }}
                    >
                      {sortOrder === 'asc' ? <SortAscendingOutlined /> : <SortDescendingOutlined />}
                    </IconButton>
                  </Tooltip>

                  {canCreateProjects && (
                    <AddButton
                      variant="contained"
                      startIcon={<PlusOutlined />}
                      onClick={handleAdd}
                      sx={{
                        textTransform: 'none',
                        fontWeight: 600,
                        px: 2.5,
                        py: 1,
                        whiteSpace: 'nowrap',
                        minWidth: 'fit-content',
                        background: 'linear-gradient(135deg, #00BCD4 0%, #2196F3 50%, #1A237E 100%)',
                        '&:hover': {
                          background: 'linear-gradient(135deg, #00ACC1 0%, #1976D2 50%, #0D47A1 100%)',
                        }
                      }}
                    >
                      Add Project
                    </AddButton>
                  )}
                </Stack>
              )}
            </Stack>

            {/* Mobile: Add Project Button (prominent CTA) - only show if user can create */}
            {matchDownSM && canCreateProjects && (
              <AddButton
                variant="contained"
                startIcon={<PlusOutlined />}
                onClick={handleAdd}
                fullWidth
                sx={{
                  textTransform: 'none',
                  fontWeight: 600,
                  px: 2,
                  py: 1.25,
                  whiteSpace: 'nowrap',
                  background: 'linear-gradient(135deg, #00BCD4 0%, #2196F3 50%, #1A237E 100%)',
                  '&:hover': {
                    background: 'linear-gradient(135deg, #00ACC1 0%, #1976D2 50%, #0D47A1 100%)',
                  }
                }}
              >
                Add Project
              </AddButton>
            )}
          </Stack>

          {/* Filters Panel */}
          <Collapse in={showFilters}>
            {/* Filter Controls Section */}
            <Box sx={{
              bgcolor: 'grey.50',
              p: matchDownSM ? 1.5 : 2.5,
              borderRadius: 1,
              position: 'relative'
            }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 600, color: 'text.primary' }}>
                  Filter Options
                  {getActiveFilterCount() > 0 && (
                    <Chip
                      label={getActiveFilterCount()}
                      size="small"
                      color="primary"
                      sx={{ ml: 1, height: 20, fontSize: '0.7rem' }}
                    />
                  )}
                </Typography>

                <Stack direction="row" spacing={1} alignItems="center">
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={hideCompleted}
                        onChange={(e) => setHideCompleted(e.target.checked)}
                      />
                    }
                    label={
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500 }}>
                        Hide Completed
                      </Typography>
                    }
                    sx={{ mr: 1 }}
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={showArchived}
                        onChange={(e) => setShowArchived(e.target.checked)}
                      />
                    }
                    label={
                      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500 }}>
                        Show Archived
                      </Typography>
                    }
                    sx={{ mr: 1 }}
                  />
                  {getActiveFilterCount() > 0 && (
                    <Button
                      onClick={clearAllFilters}
                      size="small"
                      startIcon={<ClearOutlined />}
                      sx={{
                        textTransform: 'none',
                        fontSize: '0.75rem',
                        color: 'text.secondary',
                        '&:hover': { color: 'error.main' }
                      }}
                    >
                      Clear All
                    </Button>
                  )}

                  <IconButton
                    onClick={() => setShowFilters(false)}
                    size="small"
                    sx={{
                      color: 'text.secondary',
                      '&:hover': { bgcolor: 'action.hover' }
                    }}
                    title="Hide filters"
                  >
                    <UpOutlined />
                  </IconButton>
                </Stack>
              </Stack>
                
                <Grid container spacing={matchDownSM ? 1.5 : 2.5} alignItems="flex-start">
                  {/* Status Filter */}
                  <Grid item xs={12} sm={6} md={4} lg={2}>
                    <FormControl fullWidth size="medium">
                      <Select
                        multiple
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        displayEmpty
                        size="medium"
                        renderValue={(selected) => (
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {selected.length > 0 ? `Status (${selected.length})` : "Status"}
                          </Typography>
                        )}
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
                  </Grid>

                  {/* Type Filter */}
                  <Grid item xs={12} sm={6} md={4} lg={2}>
                    <FormControl fullWidth size="medium">
                      <Select
                        multiple
                        value={typeFilter}
                        onChange={(e) => setTypeFilter(e.target.value)}
                        displayEmpty
                        size="medium"
                        renderValue={(selected) => (
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {selected.length > 0 ? `Type (${selected.length})` : "Type"}
                          </Typography>
                        )}
                      >
                        {getUniqueValues('projectType').map((type) => (
                          <MenuItem key={type} value={type}>
                            {type}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>

                  {/* Training Recipient Filter */}
                  <Grid item xs={12} sm={6} md={4} lg={2}>
                    <FormControl fullWidth size="medium">
                      <Select
                        multiple
                        value={trainingRecipientFilter}
                        onChange={(e) => setTrainingRecipientFilter(e.target.value)}
                        displayEmpty
                        size="medium"
                        renderValue={(selected) => (
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {selected.length > 0 ? `Training Recipient (${selected.length})` : "Training Recipient"}
                          </Typography>
                        )}
                      >
                        {getUniqueValues('training_recipient').map((recipient) => (
                          <MenuItem key={recipient} value={recipient}>
                            {recipient}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>

                  {/* User Filter */}
                  <Grid item xs={12} sm={6} md={4} lg={2}>
                    <FormControl fullWidth size="medium">
                      <Select
                        multiple
                        value={userFilter}
                        onChange={(e) => setUserFilter(e.target.value)}
                        displayEmpty
                        size="medium"
                        renderValue={(selected) => (
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {selected.length > 0 ? `User (${selected.length})` : "User"}
                          </Typography>
                        )}
                      >
                        {getUniqueValues('user').map((user) => (
                          <MenuItem key={user} value={user}>
                            {user}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>

                  {/* Topics Filter */}
                  <Grid item xs={12} sm={6} md={4} lg={2}>
                    <FormControl fullWidth size="medium">
                      <Select
                        multiple
                        value={tagFilter}
                        onChange={(e) => setTagFilter(e.target.value)}
                        displayEmpty
                        size="medium"
                        renderValue={(selected) => (
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {selected.length > 0 ? `Topics (${selected.length})` : "Topics"}
                          </Typography>
                        )}
                      >
                        {getUniqueValues('tags').map((tag) => (
                          <MenuItem key={tag} value={tag}>
                            {tag}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>

                  {/* Organization Filter */}
                  <Grid item xs={12} sm={6} md={4} lg={2}>
                    <FormControl fullWidth size="medium">
                      <Select
                        multiple
                        value={organizationFilter}
                        onChange={(e) => setOrganizationFilter(e.target.value)}
                        displayEmpty
                        size="medium"
                        renderValue={(selected) => (
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {selected.length > 0 ? `Organization (${selected.length})` : "Organization"}
                          </Typography>
                        )}
                      >
                        {getUniqueValues('organization').map((org) => (
                          <MenuItem key={org} value={org}>
                            {org}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>

                  {/* Sub-Organization Filter */}
                  <Grid item xs={12} sm={6} md={4} lg={2}>
                    <FormControl fullWidth size="medium">
                      <Select
                        multiple
                        value={subOrganizationFilter}
                        onChange={(e) => setSubOrganizationFilter(e.target.value)}
                        displayEmpty
                        size="medium"
                        renderValue={(selected) => (
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {selected.length > 0 ? `Sub-Organization (${selected.length})` : "Sub-Organization"}
                          </Typography>
                        )}
                      >
                        {getUniqueValues('sub_organization').map((subOrg) => (
                          <MenuItem key={subOrg} value={subOrg}>
                            {subOrg}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>

                  {/* Date Range Filter */}
                  <Grid item xs={12} sm={6} md={4} lg={2}>
                    <DateRangeFilterButton
                      dateRange={dateRange}
                      onDateRangeChange={setDateRange}
                      sx={{ width: '100%' }}
                    />
                  </Grid>
                </Grid>
              </Box>
            </Collapse>

          {/* Results Summary - Desktop only (mobile shows compact version in search row) */}
          {!matchDownSM && (
            <Box sx={{ textAlign: 'right' }}>
              <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500 }}>
                <strong>{userCard.length}</strong> {getActiveFilterCount() > 0 ? `of ${projects?.length || 0}` : ''} projects
                {getActiveFilterCount() > 0 && (
                  <span style={{ color: 'var(--mui-palette-primary-main)' }}>
                    {' '}• {getActiveFilterCount()} filter{getActiveFilterCount() !== 1 ? 's' : ''} active
                  </span>
                )}
              </Typography>
            </Box>
          )}
        </Stack>
      </Paper>
      {hasError ? (
        <Grid container spacing={3}>
          <ErrorDisplay />
        </Grid>
      ) : (loading || !initialLoadComplete) ? (
        <LoadingDisplay />
      ) : userCard.length > 0 ? (
        <Grid container spacing={matchDownSM ? 2 : 3}>
          <AnimatePresence mode="popLayout">
            {_DATA.currentData().map((project) => (
              <Grid item xs={12} sm={6} md={6} lg={4} key={project.id}>
                <motion.div
                  layout
                  initial={{ opacity: 0, scale: 0.8, y: 20 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.8, y: -20 }}
                  transition={{
                    duration: 0.3,
                    layout: { duration: 0.4, ease: "easeInOut" }
                  }}
                  style={{ width: '100%', height: '100%' }}
                >
                  <ProjectCard
                    Project={project}
                    projectId={project.id}
                  />
                </motion.div>
              </Grid>
            ))}
          </AnimatePresence>
        </Grid>
      ) : (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '400px',
            textAlign: 'center',
            p: 4
          }}
        >
          <Typography variant="h4" color="text.primary" gutterBottom>
            {canCreateProjects ? 'Create Your First Project' : 'No Projects Available'}
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ mb: 3, maxWidth: 400 }}>
            {canCreateProjects
              ? 'Get started by creating a new training project. You can add curriculums, participants, and schedule events.'
              : 'There are no projects to display. Contact your administrator if you believe you should have access to projects.'}
          </Typography>
          {canCreateProjects && (
            <AddButton
              variant="contained"
              startIcon={<PlusOutlined />}
              onClick={handleAdd}
              size="large"
              sx={{
                textTransform: 'none',
                fontWeight: 600,
                px: 4,
                py: 1.5,
                background: 'linear-gradient(135deg, #00BCD4 0%, #2196F3 50%, #1A237E 100%)',
                '&:hover': {
                  background: 'linear-gradient(135deg, #00ACC1 0%, #1976D2 50%, #0D47A1 100%)',
                }
              }}
            >
              Create Project
            </AddButton>
          )}
        </Box>
      )}
      {!hasError && !loading && initialLoadComplete && userCard.length > 0 && (
        <Stack spacing={2} sx={{ p: 2.5 }} alignItems="flex-end">
          <Pagination
            count={count}
            size="medium"
            page={page}
            showFirstButton
            showLastButton
            variant="combined"
            color="primary"
            onChange={handleChangePage}
          />
        </Stack>
      )}

      {/* add project dialog */}
      <Dialog
        maxWidth="sm"
        fullWidth
        fullScreen={matchDownSM}
        TransitionComponent={matchDownSM ? Slide : PopupTransition}
        TransitionProps={matchDownSM ? { direction: "up" } : {}}
        onClose={handleDialogClose}
        open={add}
        sx={{
          "& .MuiDialog-paper": {
            p: 0,
            ...(matchDownSM && {
              margin: 0,
              maxWidth: '100%',
              maxHeight: '100%',
              borderRadius: 0
            })
          }
        }}
      >
        <AddProject
          project={project}
          onCancel={handleAdd}
          getStateChange={handleFormStateChange}
          triggerCloseConfirmation={triggerCloseConfirmation}
          onCloseConfirmationHandled={resetCloseConfirmationTrigger}
        />
      </Dialog>

    </Fragment>
  );
};

export default ProjectsList;
