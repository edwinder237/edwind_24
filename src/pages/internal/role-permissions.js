import { useState, useEffect } from 'react';

// material-ui
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  IconButton,
  Paper,
  Stack,
  Switch,
  Tooltip,
  Typography,
  alpha,
  useTheme
} from '@mui/material';

// icons
import {
  SettingOutlined,
  LockOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DownOutlined,
  ReloadOutlined
} from '@ant-design/icons';

// project imports
import Layout from 'layout';
import MainCard from 'components/MainCard';
import useUser from 'hooks/useUser';
import { useGetDefaultRolesQuery, useGetDefaultRolePermissionsQuery, useSaveDefaultRolePermissionsMutation, EACH_TIME } from 'store/api/ownerConsoleApi';
import { refusalOf } from 'store/api/organizationApi';

// Category labels
const CATEGORY_CONFIG = {
  projects: { label: 'Projects', icon: '📁' },
  courses: { label: 'Courses & Curriculums', icon: '📚' },
  events: { label: 'Events & Schedule', icon: '📅' },
  participants: { label: 'Participants', icon: '👥' },
  assessments: { label: 'Assessments', icon: '📝' },
  timeline: { label: 'Timeline', icon: '📊' },
  kirkpatrick: { label: 'Kirkpatrick Evaluations', icon: '📈' },
  reports: { label: 'Reports & Certificates', icon: '📋' },
  resources: { label: 'Resources', icon: '🏢' },
  user_management: { label: 'User Management', icon: '👤' },
  settings: { label: 'Settings', icon: '⚙️' }
};

const LEVEL_COLORS = {
  2: 'primary',
  3: 'secondary',
  4: 'default'
};

// ==============================|| INTERNAL - DEFAULT ROLE PERMISSIONS ||============================== //

const RolePermissionsPage = () => {
  const theme = useTheme();
  const { user, isLoading: userLoading } = useUser();

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Permission dialog
  const [selectedRole, setSelectedRole] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [savingPermission, setSavingPermission] = useState(null);
  const [expandedCategories, setExpandedCategories] = useState([]);
  const [savingCategory, setSavingCategory] = useState(null);

  const isOwner = user?.isPlatformAdmin === true;

  // All roles, asked each time the page opens and after each change
  const rolesAnswer = useGetDefaultRolesQuery(undefined, { ...EACH_TIME, skip: !isOwner });
  const roles = rolesAnswer.data ?? [];
  const loading = rolesAnswer.isFetching;
  const fetchRoles = () => { setError(''); rolesAnswer.refetch(); };

  // The open role's permissions, asked each time its window opens and after each change there
  const permissionsAnswer = useGetDefaultRolePermissionsQuery(selectedRole?.id, { ...EACH_TIME, skip: !dialogOpen || !selectedRole });
  const rolePermissions = dialogOpen ? permissionsAnswer.currentData ?? null : null;
  const permissionsLoading = permissionsAnswer.isFetching;
  const [savePermissions] = useSaveDefaultRolePermissionsMutation();

  useEffect(() => {
    if (rolesAnswer.error) setError(refusalOf(rolesAnswer.error, 'Failed to fetch roles'));
  }, [rolesAnswer.error]);
  useEffect(() => {
    if (permissionsAnswer.error) setError(refusalOf(permissionsAnswer.error, 'Failed to fetch permissions'));
  }, [permissionsAnswer.error]);

  // Toggle all permissions in a category
  const handleToggleCategoryPermissions = async (category, permissions, currentlyEnabled) => {
    setSavingCategory(category);
    setSuccess('');
    try {
      const newState = !currentlyEnabled;
      const updates = permissions.map(p => ({
        permissionId: p.id,
        isEnabled: newState
      }));

      // The role's permissions and the role list are asked again after it
      await savePermissions({ roleId: selectedRole.id, updates }).unwrap();
      setSuccess(`All ${CATEGORY_CONFIG[category]?.label || category} permissions ${newState ? 'enabled' : 'disabled'}`);
    } catch (err) {
      console.error('Error toggling category permissions:', err);
      setError(refusalOf(err, 'Failed to update permissions'));
    } finally {
      setSavingCategory(null);
    }
  };

  // Toggle a single permission
  const handleTogglePermission = async (permissionId, currentEnabled) => {
    setSavingPermission(permissionId);
    setSuccess('');
    try {
      const saved = await savePermissions({ roleId: selectedRole.id, permissionId, isEnabled: !currentEnabled }).unwrap();
      setSuccess(`${saved.permissionKey} ${!currentEnabled ? 'enabled' : 'disabled'}`);
    } catch (err) {
      console.error('Error toggling permission:', err);
      setError(refusalOf(err, 'Failed to update permission'));
    } finally {
      setSavingPermission(null);
    }
  };

  const handleOpenPermissions = (role) => {
    setSelectedRole(role);
    setDialogOpen(true);
    setSuccess('');
    setExpandedCategories([]);
  };

  const handleClosePermissions = () => {
    setDialogOpen(false);
    setSelectedRole(null);
    setExpandedCategories([]);
    setSuccess('');
  };

  const handleToggleCategory = (category) => {
    setExpandedCategories(prev =>
      prev.includes(category)
        ? prev.filter(c => c !== category)
        : [...prev, category]
    );
  };


  if (userLoading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!isOwner) {
    return (
      <Container maxWidth="lg" sx={{ py: 4 }}>
        <MainCard>
          <Typography variant="h5" color="error">Access Denied</Typography>
          <Typography variant="body1" sx={{ mt: 2 }}>
            This page is only accessible to platform owners.
          </Typography>
        </MainCard>
      </Container>
    );
  }

  return (
    <Container maxWidth="xl" sx={{ py: 3 }}>
      <MainCard
        title="Default Role Permissions"
        secondary={
          <Button
            variant="outlined"
            startIcon={<ReloadOutlined />}
            onClick={fetchRoles}
            disabled={loading}
          >
            Refresh
          </Button>
        }
      >
        {/* Info */}
        <Alert severity="info" sx={{ mb: 3 }}>
          <Typography variant="body2">
            Manage <strong>system-wide default permissions</strong> for each application role (Level 2-4).
            Changes here apply to all organizations unless overridden at the organization level.
            Level 0-1 roles (Owner/Admin) are managed via WorkOS and always have full access.
          </Typography>
        </Alert>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
            {error}
          </Alert>
        )}

        {/* Roles Grid */}
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
            <CircularProgress />
          </Box>
        ) : (
          <Grid container spacing={3}>
            {roles.map((role) => (
              <Grid
                key={role.id}
                size={{
                  xs: 12,
                  sm: 6,
                  md: 4
                }}>
                <Card
                  variant="outlined"
                  sx={{
                    height: '100%',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    '&:hover': {
                      borderColor: theme.palette.primary.main,
                      boxShadow: theme.shadows[4]
                    }
                  }}
                  onClick={() => handleOpenPermissions(role)}
                >
                  <CardContent>
                    <Stack spacing={2}>
                      <Stack
                        direction="row"
                        sx={{
                          justifyContent: "space-between",
                          alignItems: "flex-start"
                        }}>
                        <Box>
                          <Typography variant="h5" gutterBottom>
                            {role.name}
                          </Typography>
                          <Chip
                            label={`Level ${role.hierarchyLevel}`}
                            size="small"
                            color={LEVEL_COLORS[role.hierarchyLevel] || 'default'}
                            variant="outlined"
                          />
                        </Box>
                        <IconButton size="small" color="primary">
                          <SettingOutlined />
                        </IconButton>
                      </Stack>

                      <Typography variant="body2" sx={{
                        color: "text.secondary"
                      }}>
                        {role.description}
                      </Typography>

                      <Divider />

                      <Stack
                        direction="row"
                        sx={{
                          justifyContent: "space-between",
                          alignItems: "center"
                        }}>
                        <Typography variant="caption" sx={{
                          color: "text.secondary"
                        }}>
                          {role.permissionCount} default permissions
                        </Typography>
                        <Chip
                          label="Manage"
                          size="small"
                          color="primary"
                          variant="outlined"
                          icon={<LockOutlined />}
                        />
                      </Stack>
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>
        )}
      </MainCard>

      {/* Permissions Dialog */}
      <Dialog
        open={dialogOpen}
        onClose={handleClosePermissions}
        maxWidth="md"
        fullWidth
        slotProps={{
          paper: { sx: { maxHeight: '90vh' } }
        }}
      >
        <DialogTitle>
          <Stack
            direction="row"
            sx={{
              justifyContent: "space-between",
              alignItems: "center"
            }}>
            <Box>
              <Typography variant="h5">
                {selectedRole?.name} — Default Permissions
              </Typography>
              <Typography variant="body2" sx={{
                color: "text.secondary"
              }}>
                System-wide defaults for all organizations
              </Typography>
            </Box>
            {rolePermissions && (
              <Chip
                label={`${rolePermissions.totalEnabled} / ${rolePermissions.totalPermissions}`}
                size="small"
                color="primary"
                variant="outlined"
              />
            )}
          </Stack>
        </DialogTitle>

        <DialogContent dividers>
          {permissionsLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress />
            </Box>
          ) : rolePermissions ? (
            <Stack spacing={2}>
              {/* Legend */}
              <Paper variant="outlined" sx={{ p: 2, bgcolor: alpha(theme.palette.primary.main, 0.04) }}>
                <Stack direction="row" spacing={3} sx={{
                  flexWrap: "wrap"
                }}>
                  <Stack direction="row" spacing={1} sx={{
                    alignItems: "center"
                  }}>
                    <CheckCircleOutlined style={{ color: theme.palette.success.main }} />
                    <Typography variant="caption">Enabled</Typography>
                  </Stack>
                  <Stack direction="row" spacing={1} sx={{
                    alignItems: "center"
                  }}>
                    <CloseCircleOutlined style={{ color: theme.palette.text.disabled }} />
                    <Typography variant="caption">Disabled</Typography>
                  </Stack>
                </Stack>
              </Paper>

              {success && (
                <Alert severity="success" onClose={() => setSuccess('')}>
                  {success}
                </Alert>
              )}

              {/* Permission Categories */}
              {Object.entries(rolePermissions.permissionsByCategory).map(([category, permissions]) => {
                const allEnabled = permissions.every(p => p.isEnabled);
                const someEnabled = permissions.some(p => p.isEnabled);
                return (
                <Accordion
                  key={category}
                  expanded={expandedCategories.includes(category)}
                  onChange={() => handleToggleCategory(category)}
                  variant="outlined"
                >
                  <AccordionSummary component="div" expandIcon={<DownOutlined />}>
                      <Stack
                        direction="row"
                        spacing={2}
                        sx={{
                          alignItems: "center",
                          width: '100%',
                          mr: 1
                        }}>
                      <Typography variant="body1" sx={{ flex: 1 }}>
                        {CATEGORY_CONFIG[category]?.icon} {CATEGORY_CONFIG[category]?.label || category}
                      </Typography>
                      <Chip
                        label={`${permissions.filter(p => p.isEnabled).length}/${permissions.length}`}
                        size="small"
                        color={allEnabled ? 'success' : 'default'}
                        variant="outlined"
                      />
                      <Tooltip title={someEnabled ? 'Disable all' : 'Enable all'}>
                        <Switch
                          checked={someEnabled}
                          onChange={(e) => {
                            e.stopPropagation();
                            handleToggleCategoryPermissions(category, permissions, someEnabled);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          disabled={savingCategory === category}
                          size="small"
                          color="success"
                        />
                      </Tooltip>
                      {savingCategory === category && (
                        <CircularProgress size={16} />
                      )}
                    </Stack>
                  </AccordionSummary>
                  <AccordionDetails>
                    <Stack spacing={1}>
                      {permissions.map((perm) => (
                        <Paper
                          key={perm.id}
                          variant="outlined"
                          sx={{ p: 1.5 }}
                        >
                          <Stack
                            direction="row"
                              sx={{
                                justifyContent: "space-between",
                                alignItems: "center"
                              }}>
                            <Box sx={{ flex: 1 }}>
                                <Typography variant="body2" sx={{
                                  fontWeight: 500
                                }}>
                                {perm.name}
                              </Typography>
                                <Typography variant="caption" sx={{
                                  color: "text.secondary"
                                }}>
                                {perm.key}
                              </Typography>
                            </Box>
                              <Stack direction="row" spacing={1} sx={{
                                alignItems: "center"
                              }}>
                              <FormControlLabel
                                control={
                                  <Switch
                                    checked={perm.isEnabled}
                                    onChange={() => handleTogglePermission(perm.id, perm.isEnabled)}
                                    disabled={savingPermission === perm.id}
                                    size="small"
                                    color={perm.isEnabled ? 'success' : 'default'}
                                  />
                                }
                                label=""
                                sx={{ m: 0 }}
                              />
                              {savingPermission === perm.id && (
                                <CircularProgress size={16} />
                              )}
                            </Stack>
                          </Stack>
                        </Paper>
                      ))}
                    </Stack>
                  </AccordionDetails>
                </Accordion>
                );
              })}
            </Stack>
          ) : null}
        </DialogContent>

        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={handleClosePermissions}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
};

RolePermissionsPage.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default RolePermissionsPage;
