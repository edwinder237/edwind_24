import { useState, useEffect } from 'react';
import PropTypes from 'prop-types';

// material-ui
import {
  Alert,
  Button,
  CircularProgress,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Typography
} from '@mui/material';

// icons
import { SaveOutlined, ArrowLeftOutlined } from '@ant-design/icons';

// project imports
import MainCard from 'components/MainCard';
import SignOutEverywhere from 'components/SignOutEverywhere';
import { useUpdateUserMutation, useChangeUserRoleMutation, useChangeUserAppRoleMutation } from 'store/api/adminApi';
import { refusalOf } from 'store/api/organizationApi';

// Admin roles that are determined by WorkOS (Level 0-1)
const ADMIN_WORKOS_ROLES = ['owner', 'admin', 'organization admin', 'org admin', 'org-admin', 'administrator'];

const NAME_LOCKED = "Can't be changed here: this person also belongs to another organization";

// ==============================|| EDIT USER PANEL ||============================== //

const EditUserDialog = ({ onClose, user, subOrganizations, systemRoles }) => {
  // Each saved change asks the users list again, and the signed-in person quietly (their own role may change)
  const [updateUser] = useUpdateUserMutation();
  const [changeUserRole] = useChangeUserRoleMutation();
  const [changeUserAppRole] = useChangeUserAppRoleMutation();
  const [loading, setLoading] = useState(false);
  const [roleLoading, setRoleLoading] = useState(false);
  const [appRoleLoading, setAppRoleLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // As in the list: neither their account nor their membership here is off
  const isOnHere = user?.isActive !== false;

  // Check if user has admin WorkOS role (Level 0-1)
  const isAdminUser = user?.role && ADMIN_WORKOS_ROLES.includes(user.role.toLowerCase());

  // The platform owner role is managed in WorkOS only and cannot be changed from this dialog
  const isOwnerUser = user?.role?.toLowerCase().trim() === 'owner';

  // Form state
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    role: 'member',
    sub_organizationId: '',
    isActive: true,
    appRoleId: ''
  });

  // Initialize form when user changes
  useEffect(() => {
    if (user) {
      setFormData({
        firstName: user.firstName || '',
        lastName: user.lastName || '',
        role: user.role || 'member',
        sub_organizationId: user.sub_organization?.id || '',
        isActive: user.isActive !== false,
        appRoleId: user.appRole?.id || ''
      });
      setError('');
      setSuccess('');
    }
  }, [user]);

  const handleChange = (field) => (event) => {
    const value = field === 'isActive' ? event.target.checked : event.target.value;
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
    setError('');
  };

  // Update local fields (name, sub-org, isActive)
  const handleSaveLocal = async () => {
    setLoading(true);
    setError('');
    setSuccess('');

    try {
      const saved = await updateUser({
        userId: user.id,
        ...(!user.isNameLocked && {
          firstName: formData.firstName,
          lastName: formData.lastName,
          name: `${formData.firstName} ${formData.lastName}`.trim()
        }),
        sub_organizationId: formData.sub_organizationId || null,
        isActive: formData.isActive
      }).unwrap();

      if (saved.success) {
        setSuccess('User updated successfully');
      }
    } catch (err) {
      console.error('Update error:', err);
      setError(refusalOf(err, 'Failed to update user'));
    } finally {
      setLoading(false);
    }
  };

  // Update role via WorkOS
  const handleSaveRole = async () => {
    if (!user.isLinked) {
      setError('Cannot update role: User is not linked to WorkOS');
      return;
    }

    setRoleLoading(true);
    setError('');
    setSuccess('');

    try {
      const saved = await changeUserRole({ userId: user.id, role: formData.role }).unwrap();

      if (saved.success) {
        setSuccess('Role updated successfully');
      }
    } catch (err) {
      console.error('Role update error:', err);
      setError(refusalOf(err, 'Failed to update role'));
    } finally {
      setRoleLoading(false);
    }
  };

  // Update application role (Level 2-4)
  const handleSaveAppRole = async () => {
    setAppRoleLoading(true);
    setError('');
    setSuccess('');

    try {
      const saved = await changeUserAppRole({ userId: user.id, roleId: formData.appRoleId || null }).unwrap();

      if (saved.success) {
        setSuccess(saved.message || 'Application role updated successfully');
      }
    } catch (err) {
      console.error('App role update error:', err);
      setError(refusalOf(err, 'Failed to update application role'));
    } finally {
      setAppRoleLoading(false);
    }
  };

  const handleBack = () => {
    if (!loading && !roleLoading && !appRoleLoading) {
      onClose(success !== '');
    }
  };

  if (!user) return null;

  const userName = user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email;

  return (
    <MainCard
      title={
        <Typography variant="h5">
          Edit User: {userName}
        </Typography>
      }
      secondary={
        <Button
          variant="outlined"
          startIcon={<ArrowLeftOutlined />}
          onClick={handleBack}
          disabled={loading || roleLoading || appRoleLoading}
        >
          Back to Users
        </Button>
      }
    >
      <Grid container spacing={2}>
        {/* Error/Success alerts */}
        {error && (
          <Grid size={12}>
            <Alert severity="error" onClose={() => setError('')}>{error}</Alert>
          </Grid>
        )}
        {success && (
          <Grid size={12}>
            <Alert severity="success" onClose={() => setSuccess('')}>{success}</Alert>
          </Grid>
        )}

        {/* User Info Section */}
        <Grid size={12}>
          <Typography variant="subtitle2" gutterBottom sx={{
            color: "text.secondary"
          }}>
            User Information
          </Typography>
        </Grid>

        {/* First Name */}
        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            label="First Name"
            value={formData.firstName}
            onChange={handleChange('firstName')}
            disabled={loading || user.isNameLocked}
          />
          {user.isNameLocked && <FormHelperText sx={{ mx: 1.75 }}>{NAME_LOCKED}</FormHelperText>}
        </Grid>

        {/* Last Name */}
        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            label="Last Name"
            value={formData.lastName}
            onChange={handleChange('lastName')}
            disabled={loading || user.isNameLocked}
          />
        </Grid>

        {/* Sub-Organization */}
        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <FormControl fullWidth>
            <InputLabel>Sub-Organization</InputLabel>
            <Select
              value={formData.sub_organizationId}
              label="Sub-Organization"
              onChange={handleChange('sub_organizationId')}
              disabled={loading || user.isPlacedElsewhere}
            >
              <MenuItem value="">
                <em>None</em>
              </MenuItem>
              {subOrganizations.map((subOrg) => (
                <MenuItem key={subOrg.id} value={subOrg.id}>
                  {subOrg.title}
                </MenuItem>
              ))}
            </Select>
            {user.isPlacedElsewhere && <FormHelperText>Can&apos;t be changed at the moment</FormHelperText>}
          </FormControl>
        </Grid>

        {/* Active Status */}
        <Grid
          sx={{ display: 'flex', alignItems: 'center' }}
          size={{
            xs: 12,
            sm: 6
          }}>
          <FormControlLabel
            control={
              <Switch
                checked={formData.isActive}
                onChange={handleChange('isActive')}
                color="success"
                disabled={loading || user.isOffByPlatform}
              />
            }
            label={formData.isActive ? 'Active' : 'Inactive'}
          />
          {user.isOffByPlatform && <FormHelperText>Switched off by EDWIND. Please contact support.</FormHelperText>}
        </Grid>

        <Grid size={12}>
          <Button
            variant="contained"
            onClick={handleSaveLocal}
            disabled={loading || roleLoading}
            startIcon={loading ? <CircularProgress size={16} /> : <SaveOutlined />}
          >
            {loading ? 'Saving...' : 'Save Changes'}
          </Button>
        </Grid>

        <Grid size={12}>
          <Divider sx={{ my: 1 }} />
        </Grid>

        {/* Role Section (WorkOS) */}
        <Grid size={12}>
          <Typography variant="subtitle2" gutterBottom sx={{
            color: "text.secondary"
          }}>
            Role (Managed by WorkOS)
          </Typography>
          {!user.isLinked && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              This user is not linked to WorkOS. Role cannot be changed.
            </Alert>
          )}
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 8
          }}>
          <FormControl fullWidth>
            <InputLabel>Role</InputLabel>
            <Select
              value={formData.role}
              label="Role"
              onChange={handleChange('role')}
              disabled={roleLoading || !user.isLinked || isOwnerUser}
            >
              <MenuItem value="member">Member</MenuItem>
              <MenuItem value="admin">Admin</MenuItem>
              {/* Owner is the platform owner role: shown read-only, never assignable here */}
              {isOwnerUser && <MenuItem value="owner" disabled>Owner</MenuItem>}
            </Select>
          </FormControl>
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 4
          }}>
          <Button
            fullWidth
            variant="outlined"
            onClick={handleSaveRole}
            disabled={loading || roleLoading || !user.isLinked || isOwnerUser}
            startIcon={roleLoading ? <CircularProgress size={16} /> : null}
            sx={{ height: '56px' }}
          >
            {roleLoading ? 'Updating...' : 'Update Role'}
          </Button>
        </Grid>

        <Grid size={12}>
          <Divider sx={{ my: 1 }} />
        </Grid>

        {/* App Role Section (Level 2-4) */}
        <Grid size={12}>
          <Typography variant="subtitle2" gutterBottom sx={{
            color: "text.secondary"
          }}>
            Application Role (Permissions)
          </Typography>
          {isAdminUser ? (
            <Alert severity="info" sx={{ mb: 2 }}>
              This user has Admin/Owner access via WorkOS. Application roles are not applicable for admin-tier users.
            </Alert>
          ) : (
            <Alert severity="info" sx={{ mb: 2 }}>
              App roles control what features the user can access within the platform.
            </Alert>
          )}
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 8
          }}>
          <FormControl fullWidth>
            <InputLabel>Application Role</InputLabel>
            <Select
              value={formData.appRoleId || ''}
              label="Application Role"
              onChange={handleChange('appRoleId')}
              disabled={appRoleLoading || isAdminUser}
            >
              <MenuItem value="">
                <em>Not assigned (defaults to Viewer)</em>
              </MenuItem>
              {systemRoles.map((role) => (
                <MenuItem key={role.id} value={role.id}>
                  <Stack>
                    <Typography variant="body2">{role.name}</Typography>
                    <Typography variant="caption" sx={{
                      color: "text.secondary"
                    }}>
                      {role.description}
                    </Typography>
                  </Stack>
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 4
          }}>
          <Button
            fullWidth
            variant="outlined"
            onClick={handleSaveAppRole}
            disabled={loading || appRoleLoading || isAdminUser}
            startIcon={appRoleLoading ? <CircularProgress size={16} /> : null}
            sx={{ height: '56px' }}
          >
            {appRoleLoading ? 'Updating...' : 'Update App Role'}
          </Button>
        </Grid>

        <Grid size={12}>
          <Divider sx={{ my: 1 }} />
        </Grid>

        {/* Sign-ins */}
        <Grid size={12}>
          <Typography variant="subtitle2" gutterBottom sx={{
            color: "text.secondary"
          }}>
            Sign-ins
          </Typography>
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              mb: 2
            }}>
            {!user.isLinked && 'This person has not signed in yet.'}
            {user.isLinked && (isOnHere ? 'For a lost device, for example. They can sign in again.' : 'This person is switched off here.')}
          </Typography>
          {user.isLinked && isOnHere && (
            <SignOutEverywhere
              address={`/api/admin/users/${user.id}/sign-out`}
              question="This signs them out on all devices, also from other organizations they may belong to. What they have not saved is lost."
              unfinished="They are signed out. But the sign-in service could not be reached, so a device may still get in again without a password. Please do this once more in a few minutes."
              onEnded={() => {
                setError('');
                setSuccess('Signed out on all devices');
              }}
            />
          )}
        </Grid>
      </Grid>
    </MainCard>
  );
};

EditUserDialog.propTypes = {
  onClose: PropTypes.func.isRequired,
  user: PropTypes.object,
  subOrganizations: PropTypes.array,
  systemRoles: PropTypes.array
};

EditUserDialog.defaultProps = {
  user: null,
  subOrganizations: [],
  systemRoles: []
};

export default EditUserDialog;
