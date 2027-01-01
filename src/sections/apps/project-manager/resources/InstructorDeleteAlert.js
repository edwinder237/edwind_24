import PropTypes from 'prop-types';
import { useState } from 'react';

// material-ui
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  Stack,
  Typography,
  CircularProgress
} from '@mui/material';

// project import
import Avatar from 'components/@extended/Avatar';
import { PopupTransition } from 'components/@extended/Transitions';
import { useDeleteInstructorMutation, useUpdateInstructorMutation } from 'store/api/teamApi';
import { refusalOf } from 'store/api/organizationApi';

// assets
import { DeleteFilled, StopOutlined } from '@ant-design/icons';

// ==============================|| INSTRUCTOR - DELETE ||============================== //

export default function InstructorDeleteAlert({ instructor, open, handleClose, onDeleteSuccess, onDeactivateSuccess }) {
  const [deleting, setDeleting] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  // A refused delete or switch-off says why in the window, which stays open
  const [refusal, setRefusal] = useState(null);
  // A saved change asks the instructors again, and the projects they teach in where open
  const [deleteInstructor] = useDeleteInstructorMutation();
  const [updateInstructor] = useUpdateInstructorMutation();
  const close = () => {
    setRefusal(null);
    handleClose();
  };

  const hasAssignments = instructor && (
    (instructor.projectCount || 0) > 0 ||
    (instructor.courseCount || 0) > 0
  );

  const handleDelete = async () => {
    try {
      setDeleting(true);
      setRefusal(null);
      const deleted = await deleteInstructor(instructor.id).unwrap();

      if (deleted.success) {
        if (onDeleteSuccess) {
          onDeleteSuccess(instructor.id);
        }
        close();
      }
    } catch (error) {
      console.error('Error deleting instructor:', error);
      setRefusal(refusalOf(error, 'Failed to delete instructor'));
    } finally {
      setDeleting(false);
    }
  };

  const handleDeactivate = async () => {
    try {
      setDeactivating(true);
      setRefusal(null);
      const saved = await updateInstructor({ id: instructor.id, status: 'inactive' }).unwrap();

      if (saved.success) {
        if (onDeactivateSuccess) {
          onDeactivateSuccess(instructor.id);
        }
        close();
      }
    } catch (error) {
      console.error('Error deactivating instructor:', error);
      setRefusal(refusalOf(error, 'Failed to deactivate instructor'));
    } finally {
      setDeactivating(false);
    }
  };

  if (!instructor) return null;

  const fullName = `${instructor.firstName} ${instructor.lastName}`;

  return (
    <Dialog
      open={open}
      onClose={close}
      keepMounted
      maxWidth="xs"
      aria-labelledby="instructor-delete-title"
      aria-describedby="instructor-delete-description"
      slots={{
        transition: PopupTransition
      }}
    >
      <DialogContent sx={{ mt: 2, my: 1 }}>
        <Stack spacing={3.5} sx={{
          alignItems: "center"
        }}>
          <Avatar color={hasAssignments ? "warning" : "error"} sx={{ width: 72, height: 72, fontSize: '1.75rem' }}>
            {hasAssignments ? <StopOutlined /> : <DeleteFilled />}
          </Avatar>
          <Stack spacing={2}>
            {refusal && <Alert severity="error">{refusal}</Alert>}
            <Typography variant="h4" align="center">
              {hasAssignments ? 'Instructor has active assignments' : 'Are you sure you want to delete?'}
            </Typography>
            <Typography align="center">
              {hasAssignments ? (
                <>
                  <Typography variant="subtitle1" component="span">
                    &quot;{fullName}&quot;
                  </Typography>
                  {' '}is currently assigned to{' '}
                  <strong>{instructor.projectCount || 0}</strong> project(s) and{' '}
                  <strong>{instructor.courseCount || 0}</strong> course(s).
                  <Typography
                    variant="body2"
                    sx={{
                      color: "warning.main",
                      mt: 1,
                      fontWeight: 'bold'
                    }}>
                    You can deactivate this instructor instead, which will preserve all assignments.
                  </Typography>
                </>
              ) : (
                <>
                  By deleting
                  <Typography variant="subtitle1" component="span">
                    {' '}&quot;{fullName}&quot;{' '}
                  </Typography>
                  instructor, all associated records will also be removed.
                </>
              )}
            </Typography>
          </Stack>

          {hasAssignments ? (
            <>
              <Stack direction="row" spacing={1} sx={{ width: 1 }}>
                <Button
                  fullWidth
                  onClick={close}
                  color="secondary"
                  variant="outlined"
                  disabled={deleting || deactivating}
                >
                  Cancel
                </Button>
                <Button
                  fullWidth
                  color="warning"
                  variant="contained"
                  onClick={handleDeactivate}
                  autoFocus
                  disabled={deleting || deactivating}
                  startIcon={deactivating ? <CircularProgress size={20} color="inherit" /> : null}
                >
                  {deactivating ? 'Deactivating...' : 'Deactivate'}
                </Button>
              </Stack>
              <Button
                fullWidth
                color="error"
                variant="outlined"
                onClick={handleDelete}
                disabled={deleting || deactivating}
                startIcon={deleting ? <CircularProgress size={20} /> : null}
                size="small"
              >
                {deleting ? 'Deleting...' : 'Force Delete Anyway'}
              </Button>
            </>
          ) : (
            <Stack direction="row" spacing={2} sx={{ width: 1 }}>
              <Button
                fullWidth
                onClick={close}
                color="secondary"
                variant="outlined"
                disabled={deleting}
              >
                Cancel
              </Button>
              <Button
                fullWidth
                color="error"
                variant="contained"
                onClick={handleDelete}
                autoFocus
                disabled={deleting}
                startIcon={deleting ? <CircularProgress size={20} color="inherit" /> : null}
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </Button>
            </Stack>
          )}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

InstructorDeleteAlert.propTypes = {
  instructor: PropTypes.object,
  open: PropTypes.bool,
  handleClose: PropTypes.func,
  onDeleteSuccess: PropTypes.func,
  onDeactivateSuccess: PropTypes.func
};
