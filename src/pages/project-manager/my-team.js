import {
  Typography,
  Button,
  Stack,
  Dialog,
  TextField,
  MenuItem,
  Chip,
  Tooltip,
  IconButton,
  CircularProgress,
  Alert,
  FormControlLabel,
  Switch
} from '@mui/material';
import { EditTwoTone, DeleteTwoTone, MailOutlined, CloseOutlined } from '@ant-design/icons';
import React, { useState, useMemo, useEffect } from 'react';
import { useGetTeamInstructorsQuery, useCreateInstructorMutation, useUpdateInstructorMutation } from 'store/api/teamApi';
import { refusalOf } from 'store/api/organizationApi';
import { isPlaceholderEmail, knownEmail } from 'utils/placeholderEmail';

// project import
import Layout from 'layout';
import Page from 'components/Page';
import MainCard from 'components/MainCard';
import ScrollX from 'components/ScrollX';
import AppTable, { SelectionCell, SelectionHeader } from 'components/AppTable';
import InstructorDeleteAlert from 'sections/apps/project-manager/resources/InstructorDeleteAlert';

// ==============================|| MY TEAM ||============================== //

const MyTeam = () => {
  const [open, setOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    expertise: '',
    instructorType: 'main',
    status: 'active',
  });
  const [currentInstructor, setCurrentInstructor] = useState(null);
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [instructorToDelete, setInstructorToDelete] = useState(null);
  const [hideInactive, setHideInactive] = useState(true);

  // The instructors, asked each time the page opens and after each saved change
  const answer = useGetTeamInstructorsQuery(undefined, { refetchOnMountOrArgChange: true });
  const instructors = useMemo(() => answer.data ?? [], [answer.data]);
  const loading = answer.isFetching || answer.isUninitialized;
  const [createInstructor] = useCreateInstructorMutation();
  const [updateInstructor] = useUpdateInstructorMutation();
  useEffect(() => {
    if (answer.error) setError(refusalOf(answer.error, 'Failed to fetch instructors'));
  }, [answer.error]);

  const handleClickOpen = () => {
    setError(null); // each window starts without an earlier refusal, as before
    setOpen(true);
  };

  const handleClose = () => {
    setError(null);
    setOpen(false);
    resetForm();
  };

  const resetForm = () => {
    setFormData({
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      expertise: '',
      instructorType: 'main',
      status: 'active',
    });
  };

  const handleEditClickOpen = (instructor) => {
    setError(null);
    setCurrentInstructor(instructor);
    setFormData({
      firstName: instructor.firstName,
      lastName: instructor.lastName,
      email: knownEmail(instructor.email),
      phone: instructor.phone || '',
      expertise: Array.isArray(instructor.expertise) ? instructor.expertise.join(', ') : '',
      instructorType: instructor.instructorType,
      status: instructor.status,
    });
    setEditOpen(true);
  };

  const handleEditClose = () => {
    setError(null);
    setEditOpen(false);
    setCurrentInstructor(null);
    resetForm();
  };

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async () => {
    if (formData.firstName && formData.lastName && formData.email) {
      try {
        setSubmitting(true);

        // Convert expertise string to array
        const expertiseArray = formData.expertise
          .split(',')
          .map(skill => skill.trim())
          .filter(skill => skill.length > 0);

        // The list is asked again after it
        const created = await createInstructor({ ...formData, expertise: expertiseArray }).unwrap();

        if (created.success) {
          handleClose();
        } else {
          setError(created.message || 'Failed to create instructor');
        }
      } catch (err) {
        console.error('Error creating instructor:', err);
        setError(refusalOf(err, 'Failed to create instructor'));
      } finally {
        setSubmitting(false);
      }
    }
  };

  // Added by name only: the other details can be changed without giving an address
  const withoutEmail = isPlaceholderEmail(currentInstructor?.email);

  const handleUpdate = async () => {
    if (currentInstructor && formData.firstName && formData.lastName && (formData.email || withoutEmail)) {
      try {
        setSubmitting(true);

        // Convert expertise string to array
        const expertiseArray = formData.expertise
          .split(',')
          .map(skill => skill.trim())
          .filter(skill => skill.length > 0);

        // The list, and the projects they teach in where open, are asked again after it
        const saved = await updateInstructor({
          id: currentInstructor.id,
          ...formData,
          email: formData.email || undefined, // left as it is
          expertise: expertiseArray
        }).unwrap();

        if (saved.success) {
          handleEditClose();
        } else {
          setError(saved.message || 'Failed to update instructor');
        }
      } catch (err) {
        console.error('Error updating instructor:', err);
        setError(refusalOf(err, 'Failed to update instructor'));
      } finally {
        setSubmitting(false);
      }
    }
  };

  const handleDeleteClick = (instructor) => {
    setInstructorToDelete(instructor);
    setDeleteDialogOpen(true);
  };


  // Filter instructors based on hideInactive toggle
  const filteredInstructors = useMemo(() => {
    if (hideInactive) {
      return instructors.filter(instructor => instructor.status !== 'inactive');
    }
    return instructors;
  }, [instructors, hideInactive]);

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
      Header: "Instructor",
      id: "fullName",
      accessor: row => `${row.firstName || ''} ${row.lastName || ''}`.trim(),
      Cell: ({ row }) => {
        const { firstName, lastName } = row.original;
        return (
          <Typography variant="subtitle2">{firstName} {lastName}</Typography>
        );
      },
    },
    {
      Header: "Email",
      accessor: "email",
      Cell: ({ value }) => (
        <Stack direction="row" spacing={0.5} sx={{
          alignItems: "center"
        }}>
          <MailOutlined style={{ fontSize: '14px', color: '#666' }} />
          <Typography variant="body2">{knownEmail(value) || 'No email'}</Typography>
        </Stack>
      ),
    },
    {
      Header: "Expertise",
      accessor: "expertise",
      Cell: ({ value }) => {
        const skills = Array.isArray(value) ? value : [];
        return (
          <Stack direction="row" spacing={0.5} sx={{
            flexWrap: "wrap"
          }}>
            {skills.map((skill, index) => (
              <Chip
                key={index}
                label={skill}
                size="small"
                variant="outlined"
                color="primary"
              />
            ))}
          </Stack>
        );
      },
    },
    {
      Header: "Sub-Organization",
      id: "sub_organization_title",
      accessor: row => row.sub_organization?.title ?? '',
      Cell: ({ row }) => {
        const subOrg = row.original.sub_organization;
        return subOrg ? (
          <Chip
            label={subOrg.title}
            size="small"
            variant="outlined"
            color="default"
          />
        ) : (
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>-</Typography>
        );
      },
    },
    {
      Header: "Projects",
      accessor: "projectCount",
      className: "cell-center",
      Cell: ({ value }) => (
        <Typography variant="body2">{value || 0}</Typography>
      ),
    },
    {
      Header: "Courses",
      accessor: "courseCount",
      className: "cell-center",
      Cell: ({ value }) => (
        <Typography variant="body2">{value || 0}</Typography>
      ),
    },
    {
      Header: "Type",
      accessor: "instructorType",
      className: "cell-center",
      Cell: ({ value }) => (
        <Chip
          label={value}
          color={value === 'main' ? 'primary' : value === 'assistant' ? 'secondary' : 'default'}
          size="small"
          variant="filled"
        />
      ),
    },
    {
      Header: "Status",
      accessor: "status",
      className: "cell-center",
      Cell: ({ value }) => (
        <Chip
          label={value}
          color={value === 'active' ? 'success' : value === 'inactive' ? 'error' : 'warning'}
          size="small"
          variant="filled"
        />
      ),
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
                handleDeleteClick(row.original);
              }}
            >
              <DeleteTwoTone />
            </IconButton>
          </Tooltip>
        </Stack>
      ),
    },
  ], [instructors]);

  return (
    <Page title="My Team">
      <Typography variant="body1" sx={{ mb: 3 }}>
        Manage instructors, including their details, expertise, and roles.
      </Typography>

      <MainCard content={false}>
        {loading ? (
          <Stack
            sx={{
              alignItems: "center",
              justifyContent: "center",
              py: 10
            }}>
            <CircularProgress />
            <Typography variant="body2" sx={{ mt: 2 }}>Loading instructors...</Typography>
          </Stack>
        ) : (
          <ScrollX>
            <AppTable
              columns={columns}
              data={filteredInstructors}
              handleAdd={handleClickOpen}
              addButtonText="Add Instructor"
              initialSortBy={{ id: "fullName", desc: false }}
              initialHiddenColumns={["id", "expertise", "sub_organization_title"]}
              responsiveHiddenColumns={["email", "expertise"]}
              csvFilename="instructors-list.csv"
              emptyMessage="No instructors found"
              showRowSelection={true}
              showPagination={true}
              showGlobalFilter={true}
              showCSVExport={true}
              showSorting={true}
              showColumnToggle={true}
              customActions={
                <FormControlLabel
                  control={
                    <Switch
                      checked={hideInactive}
                      onChange={(e) => setHideInactive(e.target.checked)}
                      size="small"
                    />
                  }
                  label={<Typography variant="body2">Hide inactive</Typography>}
                  sx={{ mr: 1 }}
                />
              }
            />
          </ScrollX>
        )}
      </MainCard>

      {/* Add Instructor Dialog */}
      <Dialog
        open={open}
        onClose={handleClose}
        maxWidth="sm"
        fullWidth
        scroll="paper"
        slotProps={{
          paper: { sx: { maxHeight: '90vh' } }
        }}
      >
        <MainCard
          title="Add New Instructor"
          secondary={
            <IconButton size="small" onClick={handleClose}>
              <CloseOutlined />
            </IconButton>
          }
          content={false}
          sx={{ '& .MuiCardContent-root': { p: 0 }, height: '100%', display: 'flex', flexDirection: 'column' }}
        >
          <Stack spacing={2} sx={{ p: 2, flex: 1, overflow: 'auto' }}>
            {error && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {error}
              </Alert>
            )}
            <TextField
              autoFocus
              name="firstName"
              label="First Name"
              type="text"
              fullWidth
              value={formData.firstName}
              onChange={handleChange}
              required
            />
            <TextField
              name="lastName"
              label="Last Name"
              type="text"
              fullWidth
              value={formData.lastName}
              onChange={handleChange}
              required
            />
            <TextField
              name="email"
              label="Email Address"
              type="email"
              fullWidth
              value={formData.email}
              onChange={handleChange}
              required
            />
            <TextField
              name="phone"
              label="Phone Number"
              type="tel"
              fullWidth
              value={formData.phone}
              onChange={handleChange}
            />
            <TextField
              name="expertise"
              label="Expertise (comma-separated)"
              type="text"
              fullWidth
              multiline
              rows={2}
              value={formData.expertise}
              onChange={handleChange}
              helperText="Enter skills separated by commas (e.g., React, Node.js, TypeScript)"
            />
            <TextField
              name="instructorType"
              label="Instructor Type"
              select
              fullWidth
              value={formData.instructorType}
              onChange={handleChange}
            >
              <MenuItem value="main">Main Instructor</MenuItem>
              <MenuItem value="assistant">Assistant Instructor</MenuItem>
              <MenuItem value="secondary">Secondary Instructor</MenuItem>
            </TextField>
            <TextField
              name="status"
              label="Status"
              select
              fullWidth
              value={formData.status}
              onChange={handleChange}
            >
              <MenuItem value="active">Active</MenuItem>
              <MenuItem value="inactive">Inactive</MenuItem>
              <MenuItem value="on_leave">On Leave</MenuItem>
            </TextField>
          </Stack>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              justifyContent: "flex-end",
              px: 2,
              py: 1.5,
              borderTop: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.paper'
            }}>
            <Button onClick={handleClose} color="secondary">
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              variant="contained"
              disabled={submitting}
              startIcon={submitting && <CircularProgress size={16} />}
            >
              {submitting ? 'Adding...' : 'Add Instructor'}
            </Button>
          </Stack>
        </MainCard>
      </Dialog>

      {/* Edit Instructor Dialog */}
      <Dialog
        open={editOpen}
        onClose={handleEditClose}
        maxWidth="sm"
        fullWidth
        scroll="paper"
        slotProps={{
          paper: { sx: { maxHeight: '90vh' } }
        }}
      >
        <MainCard
          title="Edit Instructor"
          secondary={
            <IconButton size="small" onClick={handleEditClose}>
              <CloseOutlined />
            </IconButton>
          }
          content={false}
          sx={{ '& .MuiCardContent-root': { p: 0 }, height: '100%', display: 'flex', flexDirection: 'column' }}
        >
          <Stack spacing={2} sx={{ p: 2, flex: 1, overflow: 'auto' }}>
            {error && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {error}
              </Alert>
            )}
            <TextField
              autoFocus
              name="firstName"
              label="First Name"
              type="text"
              fullWidth
              value={formData.firstName}
              onChange={handleChange}
              required
            />
            <TextField
              name="lastName"
              label="Last Name"
              type="text"
              fullWidth
              value={formData.lastName}
              onChange={handleChange}
              required
            />
            <TextField
              name="email"
              label="Email Address"
              type="email"
              fullWidth
              value={formData.email}
              onChange={handleChange}
              required={!withoutEmail}
            />
            <TextField
              name="phone"
              label="Phone Number"
              type="tel"
              fullWidth
              value={formData.phone}
              onChange={handleChange}
            />
            <TextField
              name="expertise"
              label="Expertise (comma-separated)"
              type="text"
              fullWidth
              multiline
              rows={2}
              value={formData.expertise}
              onChange={handleChange}
              helperText="Enter skills separated by commas (e.g., React, Node.js, TypeScript)"
            />
            <TextField
              name="instructorType"
              label="Instructor Type"
              select
              fullWidth
              value={formData.instructorType}
              onChange={handleChange}
            >
              <MenuItem value="main">Main Instructor</MenuItem>
              <MenuItem value="assistant">Assistant Instructor</MenuItem>
              <MenuItem value="secondary">Secondary Instructor</MenuItem>
            </TextField>
            <TextField
              name="status"
              label="Status"
              select
              fullWidth
              value={formData.status}
              onChange={handleChange}
            >
              <MenuItem value="active">Active</MenuItem>
              <MenuItem value="inactive">Inactive</MenuItem>
              <MenuItem value="on_leave">On Leave</MenuItem>
            </TextField>
          </Stack>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              justifyContent: "flex-end",
              px: 2,
              py: 1.5,
              borderTop: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.paper'
            }}>
            <Button onClick={handleEditClose} color="secondary">
              Cancel
            </Button>
            <Button
              onClick={handleUpdate}
              variant="contained"
              disabled={submitting}
              startIcon={submitting && <CircularProgress size={16} />}
            >
              {submitting ? 'Updating...' : 'Update Instructor'}
            </Button>
          </Stack>
        </MainCard>
      </Dialog>

      {/* Delete Instructor Dialog */}
      <InstructorDeleteAlert
        instructor={instructorToDelete}
        open={deleteDialogOpen}
        handleClose={() => {
          setDeleteDialogOpen(false);
          setInstructorToDelete(null);
        }}
      />
    </Page>
  );
};

MyTeam.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default MyTeam;
