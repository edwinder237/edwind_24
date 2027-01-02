import { useState, useEffect, useMemo, useCallback } from 'react';
import { useDispatch } from 'react-redux';

// material-ui
import {
  Box,
  Typography,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Chip,
  IconButton,
  Tooltip,
  Alert,
  Stack,
  Fade,
  CircularProgress,
  Skeleton
} from '@mui/material';
import { Close as CloseIcon } from '@mui/icons-material';
import { EditOutlined, DeleteOutlined } from '@ant-design/icons';

// project import
import ScrollX from 'components/ScrollX';
import AppTable, { SelectionCell, SelectionHeader } from 'components/AppTable';
import { DataTableSkeleton } from 'components/DataTable';
import MainCard from 'components/MainCard';
import { openSnackbar } from 'store/reducers/snackbar';
import { isResourceLimitError } from 'components/subscription';
import {
  useGetParticipantRolesQuery,
  useCreateParticipantRoleMutation,
  useUpdateParticipantRoleMutation,
  useDeleteParticipantRoleMutation
} from 'store/api/configurationApi';
import { refusalOf, useWaitingSinceOpen } from 'store/api/organizationApi';

// assets
import { PlusOutlined } from '@ant-design/icons';

// ==============================|| PARTICIPANT ROLES TAB ||============================== //

// A refusal shows the route's own words; with no answer at all, the network sentence, as before
const saidWhy = (error, general, network) => (typeof error?.status === 'number' ? refusalOf(error, general) : network);

const NO_ROLES = [];
const BY_TITLE = { id: 'title', desc: false };

function ParticipantRolesTab() {
  const dispatch = useDispatch();
  const [open, setOpen] = useState(false);
  const [editingRole, setEditingRole] = useState(null);
  const [formData, setFormData] = useState({
    title: '',
    description: ''
  });
  const [formErrors, setFormErrors] = useState({});
  const [errorMessage, setErrorMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState({ open: false, role: null });

  // The roles, asked each time the tab opens and after each saved change. The loader shows until this
  // visit's answer is there, as before; after a saved change the list is replaced when its new answer comes.
  const rolesAnswer = useGetParticipantRolesQuery(undefined, { refetchOnMountOrArgChange: true });
  // The same list and the same sort for every render of the same answer: the table resets only for a new one
  const roles = useMemo(() => rolesAnswer.data ?? NO_ROLES, [rolesAnswer.data]);
  const loading = useWaitingSinceOpen(rolesAnswer);
  const [createParticipantRole] = useCreateParticipantRoleMutation();
  const [updateParticipantRole] = useUpdateParticipantRoleMutation();
  const [deleteParticipantRole] = useDeleteParticipantRoleMutation();

  useEffect(() => {
    if (!rolesAnswer.error) return;
    console.error('Failed to fetch participant roles:', rolesAnswer.error);
    const message = saidWhy(rolesAnswer.error, 'Failed to load participant roles', 'Network error. Please check your connection.');
    setErrorMessage(message);
    dispatch(
      openSnackbar({
        open: true,
        message,
        variant: 'alert',
        alert: { color: 'error' }
      })
    );
  }, [rolesAnswer.error, dispatch]);

  const handleAdd = useCallback(() => {
    setEditingRole(null);
    setFormData({ title: '', description: '' });
    setFormErrors({});
    setErrorMessage('');
    setOpen(true);
  }, []);

  const handleEdit = useCallback((role) => {
    setEditingRole(role);
    setFormData({
      title: role.title || '',
      description: role.description || ''
    });
    setFormErrors({});
    setErrorMessage('');
    setOpen(true);
  }, []);

  const handleDelete = useCallback((role) => {
    setDeleteConfirm({ open: true, role });
  }, []);

  const handleDeleteConfirm = useCallback(async (confirmed) => {
    if (confirmed && deleteConfirm.role) {
      const roleToDelete = deleteConfirm.role;

      try {
        // The roles, and the projects' participants where open, are asked again after it
        await deleteParticipantRole(roleToDelete.id).unwrap();
        setErrorMessage('');
        dispatch(
          openSnackbar({
            open: true,
            message: `Role "${roleToDelete.title}" deleted successfully`,
            variant: 'alert',
            alert: { color: 'success' }
          })
        );
      } catch (error) {
        console.error('Failed to delete role:', error);
        const message = saidWhy(error, 'Failed to delete role', 'Network error. Please try again.');
        setErrorMessage(message);
        dispatch(
          openSnackbar({
            open: true,
            message,
            variant: 'alert',
            alert: { color: 'error' }
          })
        );
      }
    }

    setDeleteConfirm({ open: false, role: null });
  }, [deleteConfirm.role, deleteParticipantRole, dispatch]);

  const validateForm = useCallback(() => {
    const errors = {};

    if (!formData.title?.trim()) {
      errors.title = 'Role title is required';
    } else if (formData.title.trim().length < 2) {
      errors.title = 'Role title must be at least 2 characters';
    } else if (formData.title.trim().length > 50) {
      errors.title = 'Role title must be less than 50 characters';
    }

    if (formData.description && formData.description.length > 255) {
      errors.description = 'Description must be less than 255 characters';
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  }, [formData]);

  const handleSubmit = useCallback(async () => {
    if (!validateForm()) return;

    setSubmitting(true);
    setErrorMessage('');

    try {
      const body = {
        title: formData.title.trim(),
        description: formData.description?.trim() || null
      };

      // The roles, and the projects' participants where open, are asked again after it
      if (editingRole) {
        await updateParticipantRole({ id: editingRole.id, body }).unwrap();
      } else {
        await createParticipantRole(body).unwrap();
      }

      setOpen(false);
      setFormData({ title: '', description: '' });
      setFormErrors({});
      setEditingRole(null);

      dispatch(
        openSnackbar({
          open: true,
          message: editingRole
            ? `Role "${formData.title}" updated successfully`
            : `Role "${formData.title}" created successfully`,
          variant: 'alert',
          alert: { color: 'success' }
        })
      );
    } catch (error) {
      // A plan limit: the cache has already opened the plan dialog
      if (isResourceLimitError(error?.status, error?.data)) {
        setOpen(false);
        return;
      }

      console.error('Failed to save role:', error);
      const message = saidWhy(error, 'Failed to save role', 'Network error. Please check your connection.');
      setErrorMessage(message);
      dispatch(
        openSnackbar({
          open: true,
          message,
          variant: 'alert',
          alert: { color: 'error' }
        })
      );
    } finally {
      setSubmitting(false);
    }
  }, [formData, editingRole, validateForm, createParticipantRole, updateParticipantRole, dispatch]);

  const handleClose = useCallback(() => {
    if (submitting) return;

    setOpen(false);
    setFormData({ title: '', description: '' });
    setFormErrors({});
    setEditingRole(null);
    setErrorMessage('');
  }, [submitting]);

  // Table columns configuration
  const columns = useMemo(
    () => [
      {
        Header: SelectionHeader,
        accessor: 'selection',
        Cell: SelectionCell,
        disableSortBy: true,
        disableFilters: true,
      },
      {
        Header: 'ID',
        accessor: 'id',
        className: 'cell-center',
        Cell: ({ value }) => (
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            #{value}
          </Typography>
        ),
      },
      {
        Header: 'Role Title',
        accessor: 'title',
        Cell: ({ row }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Chip
              label={row.original.title}
              variant="outlined"
              size="small"
              color="primary"
            />
          </Box>
        ),
      },
      {
        Header: 'Description',
        accessor: 'description',
        Cell: ({ value }) => (
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            {value || 'No description'}
          </Typography>
        ),
      },
      {
        Header: 'Organization',
        accessor: 'organization',
        Cell: ({ value }) => (
          <Typography variant="body2">
            {value}
          </Typography>
        ),
      },
      {
        Header: 'Status',
        accessor: 'isActive',
        className: 'cell-center',
        Cell: ({ value }) => (
          <Chip
            label={value ? 'Active' : 'Inactive'}
            size="small"
            color={value ? 'success' : 'default'}
            variant="filled"
          />
        ),
      },
      {
        Header: 'Actions',
        accessor: 'actions',
        disableSortBy: true,
        disableFilters: true,
        className: 'cell-center',
        Cell: ({ row }) => (
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Tooltip title="Edit role">
              <IconButton
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  handleEdit(row.original);
                }}
              >
                <EditOutlined />
              </IconButton>
            </Tooltip>
            <Tooltip title="Delete role">
              <IconButton
                size="small"
                color="error"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete(row.original);
                }}
              >
                <DeleteOutlined />
              </IconButton>
            </Tooltip>
          </Box>
        ),
      },
    ],
    []
  );

  if (loading) {
    return (
      <>
        <Box sx={{ mb: 3 }}>
          <Skeleton variant="text" width={600} height={24} />
        </Box>
        <DataTableSkeleton rows={10} columns={6} />
      </>
    );
  }

  return (
    <>
      <MainCard
        title="Participant Roles Management"
        content={false}
        secondary={
          <Button
            variant="contained"
            startIcon={<PlusOutlined />}
            onClick={handleAdd}
          >
            Add Role
          </Button>
        }
      >
        {errorMessage && !open && (
          <Alert severity="error" sx={{ m: 2 }}>
            {errorMessage}
          </Alert>
        )}

        {/* A new answer draws the table anew, as its own resets did when the list changed before */}
        <ScrollX>
          <AppTable
            key={rolesAnswer.fulfilledTimeStamp ?? 'first'}
            columns={columns}
            data={roles}
            handleAdd={handleAdd}
            addButtonText="Add Role"
            showAddButton={false}
            csvFilename="participant-roles-export.csv"
            emptyMessage={loading ? "Loading participant roles..." : "No participant roles available. Click 'Add Role' to create your first role."}
            initialPageSize={25}
            initialSortBy={BY_TITLE}
          />
        </ScrollX>
      </MainCard>

      {/* Add/Edit Dialog */}
      <Dialog
        open={open}
        onClose={handleClose}
        maxWidth="sm"
        fullWidth
        sx={{
          '& .MuiDialog-paper': {
            maxWidth: '500px',
            width: '100%'
          }
        }}
      >
        <MainCard
          title={editingRole ? 'Edit Participant Role' : 'Add New Participant Role'}
          secondary={
            <IconButton onClick={handleClose} size="small" disabled={submitting}>
              <CloseIcon />
            </IconButton>
          }
          content={false}
        >
          <Box sx={{ p: 3 }}>
            {errorMessage && (
              <Fade in={!!errorMessage}>
                <Alert severity="error" sx={{ mb: 3 }}>
                  {errorMessage}
                </Alert>
              </Fade>
            )}

            <TextField
              autoFocus
              label="Role Title"
              fullWidth
              variant="outlined"
              value={formData.title}
              onChange={(e) => {
                setFormData(prev => ({ ...prev, title: e.target.value }));
                if (formErrors.title) {
                  setFormErrors(prev => ({ ...prev, title: '' }));
                }
              }}
              placeholder="Enter role name (e.g., Sales Manager, Sales Rep, Team Lead, etc.)"
              error={!!formErrors.title}
              helperText={formErrors.title}
              disabled={submitting}
              sx={{ mb: 3 }}
              slotProps={{
                htmlInput: { maxLength: 50 }
              }}
            />

            <TextField
              label="Description"
              fullWidth
              variant="outlined"
              multiline
              rows={3}
              value={formData.description}
              onChange={(e) => {
                setFormData(prev => ({ ...prev, description: e.target.value }));
                if (formErrors.description) {
                  setFormErrors(prev => ({ ...prev, description: '' }));
                }
              }}
              placeholder="Brief description of the role and its responsibilities (optional)"
              error={!!formErrors.description}
              helperText={formErrors.description || `${formData.description?.length || 0}/255 characters`}
              disabled={submitting}
              sx={{ mb: 3 }}
              slotProps={{
                htmlInput: { maxLength: 255 }
              }}
            />

            {/* Preview */}
            {formData.title && (
              <Fade in={!!formData.title}>
                <Box sx={{ mb: 3, p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1 }}>Preview:</Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Chip
                      label={formData.title || 'Role Title'}
                      variant="outlined"
                      size="small"
                      color="primary"
                    />
                  </Box>
                  {formData.description && (
                    <Typography
                      variant="body2"
                      sx={{
                        color: "text.secondary",
                        mt: 1
                      }}>
                      {formData.description}
                    </Typography>
                  )}
                </Box>
              </Fade>
            )}

            <Stack direction="row" spacing={2} sx={{
              justifyContent: "flex-end"
            }}>
              <Button
                onClick={handleClose}
                variant="outlined"
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                variant="contained"
                disabled={!formData.title?.trim() || submitting || Object.keys(formErrors).length > 0}
                startIcon={submitting ? <CircularProgress size={16} /> : <PlusOutlined />}
              >
                {submitting ? 'Saving...' : (editingRole ? 'Update Role' : 'Create Role')}
              </Button>
            </Stack>
          </Box>
        </MainCard>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={deleteConfirm.open}
        onClose={() => handleDeleteConfirm(false)}
        maxWidth="sm"
      >
        <DialogTitle>
          <Typography variant="h6" color="error">
            Confirm Delete
          </Typography>
        </DialogTitle>
        <DialogContent>
          <Typography>
            Are you sure you want to delete the role <strong>&quot;{deleteConfirm.role?.title}&quot;</strong>?
          </Typography>
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              mt: 1
            }}>
            This action cannot be undone. The role will be deactivated and no longer available for selection.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => handleDeleteConfirm(false)} color="secondary">
            Cancel
          </Button>
          <Button onClick={() => handleDeleteConfirm(true)} color="error" variant="contained">
            Delete Role
          </Button>
        </DialogActions>
      </Dialog>

      {/* Resource limit dialog is now global via ResourceLimitProvider */}
    </>
  );
}

export default ParticipantRolesTab;
