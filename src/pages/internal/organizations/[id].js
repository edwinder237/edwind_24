import { useState } from 'react';
import { useRouter } from 'next/router';
import NextLink from 'next/link';

// material-ui
import {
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
  FormControl,
  FormControlLabel,
  FormHelperText,
  Grid,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Skeleton,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
  alpha,
  useTheme
} from '@mui/material';

// icons
import {
  ArrowLeftOutlined,
  CopyOutlined,
  TeamOutlined,
  ApartmentOutlined,
  ProjectOutlined,
  BookOutlined,
  UserOutlined,
  CrownOutlined,
  StarOutlined,
  RocketOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CreditCardOutlined,
  BarChartOutlined,
  StopOutlined,
  BankOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  LinkOutlined,
  SaveOutlined
} from '@ant-design/icons';

// project imports
import Layout from 'layout';
import Page from 'components/Page';
import MainCard from 'components/MainCard';
import useUser from 'hooks/useUser';
import { leftToDeactivate, stripeWarning } from 'lib/organization/deactivationState';
import {
  useGetOwnerOrganizationQuery,
  useUpdateMemberMutation,
  useRemoveMemberMutation,
  useReactivateOrganizationSubscriptionMutation,
  useSetOrganizationStatusMutation,
  useChangeOrganizationPlanMutation,
  EACH_TIME
} from 'store/api/ownerConsoleApi';
import { useGetPlansQuery, refusalOf } from 'store/api/organizationApi';

// ==============================|| TAB PANEL ||============================== //

function TabPanel({ children, value, index, ...other }) {
  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`org-detail-tabpanel-${index}`}
      aria-labelledby={`org-detail-tab-${index}`}
      {...other}
    >
      {value === index && <Box sx={{ pt: 3 }}>{children}</Box>}
    </div>
  );
}

function a11yProps(index) {
  return {
    id: `org-detail-tab-${index}`,
    'aria-controls': `org-detail-tabpanel-${index}`
  };
}

// ==============================|| COPYABLE ID ||============================== //

const CopyableId = ({ label, value }) => {
  const theme = useTheme();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!value) return;
    navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Stack
      direction="row"
      spacing={1}
      sx={{
        alignItems: "center",
        mb: 1.5
      }}>
      <Typography
        variant="body2"
        sx={{
          color: "text.secondary",
          minWidth: 160
        }}>
        {label}:
      </Typography>
      {value ? (
        <>
          <Typography
            variant="body2"
            sx={{
              fontFamily: 'monospace',
              bgcolor: alpha(theme.palette.primary.main, 0.06),
              px: 1,
              py: 0.25,
              borderRadius: 0.5
            }}
          >
            {value}
          </Typography>
          <Tooltip title={copied ? 'Copied!' : 'Copy'}>
            <IconButton size="small" onClick={handleCopy}>
              <CopyOutlined style={{ fontSize: 14 }} />
            </IconButton>
          </Tooltip>
        </>
      ) : (
        <Typography variant="body2" sx={{
          color: "text.disabled"
        }}>
          Not set
        </Typography>
      )}
    </Stack>
  );
};

// ==============================|| STAT CARD (small) ||============================== //

const StatCard = ({ title, value, icon, color = 'primary' }) => {
  const theme = useTheme();

  return (
    <Card sx={{ borderLeft: `3px solid ${theme.palette[color].main}`, height: '100%' }}>
      <CardContent sx={{ py: 2, '&:last-child': { pb: 2 } }}>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between"
          }}>
          <Box>
            <Typography variant="h4">{value}</Typography>
            <Typography variant="caption" sx={{
              color: "text.secondary"
            }}>{title}</Typography>
          </Box>
          <Box
            sx={{
              p: 1,
              borderRadius: 1.5,
              bgcolor: alpha(theme.palette[color].main, 0.1)
            }}
          >
            {icon}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
};

// ==============================|| PLAN BADGE ||============================== //

const PlanBadge = ({ planId, planName }) => {
  const config = {
    enterprise: { color: 'warning', icon: <CrownOutlined /> },
    professional: { color: 'primary', icon: <StarOutlined /> },
    essential: { color: 'default', icon: <RocketOutlined /> }
  };
  const c = config[planId] || config.essential;
  return <Chip size="small" label={planName || planId || 'No Plan'} color={c.color} icon={c.icon} variant="filled" />;
};

// ==============================|| STATUS BADGE ||============================== //

/** What the button below does, in words: it changes the status here and nothing at Stripe. */
const reactivationEffect = ({ status, subscription }) => [
  'Sets the status here to active. Nothing is started or charged at Stripe.',
  subscription.stripeSubscriptionId
    ? 'The status then follows the subscription at Stripe again.'
    : 'There is no subscription at Stripe, so members are still sent to the payment page.',
  status === 'inactive' && 'The organization itself stays deactivated.'
].filter(Boolean).join(' ');

const ReactivateSubscription = ({ org, busy, onReactivate }) => (
  ['canceled', 'suspended'].includes(org.subscription.status) && (
    <Box sx={{ mt: 2 }}>
      <Button
        variant="contained"
        color="success"
        size="small"
        onClick={onReactivate}
        disabled={busy}
        startIcon={busy ? <CircularProgress size={16} /> : <CheckCircleOutlined />}
      >
        {busy ? 'Reactivating...' : 'Reactivate Subscription'}
      </Button>
      <Typography
        variant="caption"
        sx={{
          color: "text.secondary",
          display: "block",
          mt: 1
        }}>{reactivationEffect(org)}</Typography>
    </Box>
  )
);

const StatusBadge = ({ status }) => {
  if (status === 'active' || !status) {
    return <Chip size="small" label="Active" color="success" icon={<CheckCircleOutlined />} variant="outlined" />;
  }
  if (status === 'inactive') {
    return <Chip size="small" label="Inactive" color="error" icon={<StopOutlined />} variant="outlined" />;
  }
  return <Chip size="small" label={status} color="default" icon={<CloseCircleOutlined />} variant="outlined" />;
};

// ==============================|| ORGANIZATION DETAIL PAGE ||============================== //

/** What deleting somebody does, by the `whenRemoved` of a member: the words of the window */
const REMOVAL = {
  deleted: {
    tooltip: 'Delete User',
    title: 'Delete User Permanently',
    severity: 'error',
    text: 'This action is irreversible. The user will be permanently removed from WorkOS and the database.',
    button: 'Delete Permanently'
  },
  leaves: {
    tooltip: 'Remove from Organization',
    title: 'Remove from Organization',
    severity: 'warning',
    text: 'This person also belongs to another organization and keeps their account. Only their membership in this organization ends, with their role and permissions here.',
    button: 'Remove from Organization'
  },
  refused: { tooltip: 'A platform admin cannot be deleted here' }
};

const OrganizationDetailPage = () => {
  const theme = useTheme();
  const router = useRouter();
  const { id } = router.query;
  const { user, isLoading: userLoading } = useUser();

  const [activeTab, setActiveTab] = useState(0);

  // User management state
  const [deleteDialog, setDeleteDialog] = useState({ open: false, member: null });
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [editDialog, setEditDialog] = useState({ open: false, member: null });
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', isActive: true, sub_organizationId: '' });
  const [actionLoading, setActionLoading] = useState(null);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [finishing, setFinishing] = useState(false);
  const [reactivatingSubscription, setReactivatingSubscription] = useState(false);
  const [changePlanDialogOpen, setChangePlanDialogOpen] = useState(false);
  const [changingPlan, setChangingPlan] = useState(false);

  const isOwner = user?.isPlatformAdmin === true;

  // The organization, asked each time the page opens and after each change here; the page waits for it, as before
  const orgAnswer = useGetOwnerOrganizationQuery(id, { ...EACH_TIME, skip: !id || !isOwner });
  const org = orgAnswer.currentData ?? null;
  const loading = orgAnswer.isFetching || orgAnswer.isUninitialized;
  const error = orgAnswer.error && !orgAnswer.isFetching ? refusalOf(orgAnswer.error, 'Failed to fetch organization') : '';

  // The plans to choose from, asked each time the plan window opens
  const plansAnswer = useGetPlansQuery(undefined, { ...EACH_TIME, skip: !changePlanDialogOpen });
  const plans = plansAnswer.currentData ?? [];
  const plansLoading = plansAnswer.isFetching;

  const [updateMember] = useUpdateMemberMutation();
  const [removeMember] = useRemoveMemberMutation();
  const [reactivateSubscription] = useReactivateOrganizationSubscriptionMutation();
  const [setOrganizationStatus] = useSetOrganizationStatusMutation();
  const [changeOrganizationPlan] = useChangeOrganizationPlanMutation();

  const handleTabChange = (event, newValue) => {
    setActiveTab(newValue);
    setActionError('');
    setActionSuccess('');
  };

  // ── User Edit ──
  const handleEditOpen = (member) => {
    setEditForm({
      firstName: member.firstName || '',
      lastName: member.lastName || '',
      isActive: member.isActive !== false,
      isSwitched: false,
      sub_organizationId: member.subOrganization?.id || ''
    });
    setEditDialog({ open: true, member });
    setActionError('');
    setActionSuccess('');
  };

  const handleEditSave = async () => {
    const { member } = editDialog;
    const { isActive, isSwitched, ...values } = editForm; // "off" is sent only when somebody switched it
    setActionLoading(member.id);
    setActionError('');

    try {
      // The organization is asked again after it
      await updateMember({ id, memberId: member.id, ...(isSwitched ? { ...values, isActive } : values) }).unwrap();

      setEditDialog({ open: false, member: null });
      setActionSuccess('User updated successfully');
    } catch (err) {
      setActionError(refusalOf(err, 'Failed to update user'));
    } finally {
      setActionLoading(null);
    }
  };

  // ── User Delete ──
  const handleDeleteOpen = (member) => {
    setDeleteDialog({ open: true, member });
    setDeleteConfirmText('');
    setActionError('');
    setActionSuccess('');
  };

  const removal = REMOVAL[deleteDialog.member?.whenRemoved] || REMOVAL.deleted;

  const handleConfirmDelete = async () => {
    const { member } = deleteDialog;
    setDeleteDialog({ open: false, member });
    setActionLoading(member.id);
    setActionError('');

    try {
      // It says what the window said: somebody it kept is never deleted instead
      const removed = await removeMember({ id, memberId: member.id, keepsAccount: member.whenRemoved === 'leaves' }).unwrap();
      setActionSuccess(removed.message);
    } catch (err) {
      setActionError(refusalOf(err, 'Failed to delete user'));
    } finally {
      setActionLoading(null);
    }
  };

  // ── Reactivate Subscription ──
  const handleReactivateSubscription = async () => {
    setReactivatingSubscription(true);
    setActionError('');
    setActionSuccess('');
    try {
      await reactivateSubscription(id).unwrap();
      setActionSuccess('The status here is active again. Nothing was changed at Stripe.');
    } catch (err) {
      setActionError(refusalOf(err, 'Failed to reactivate subscription'));
    } finally {
      setReactivatingSubscription(false);
    }
  };

  // ── Finish a deactivation that stopped halfway: it goes on where it stopped ──
  const handleFinishDeactivation = async () => {
    setFinishing(true);
    setActionError('');
    setActionSuccess('');
    try {
      // Asked again either way: a deactivation that stopped again has gone on as far as it could
      const finished = await setOrganizationStatus({ id, isActive: false, finish: true }).unwrap();
      if (finished?.warning) setActionError(finished.warning);
      else setActionSuccess('The deactivation is finished.');
    } catch (err) {
      setActionError(refusalOf(err, 'The deactivation could not be finished. Please try again.'));
    } finally {
      setFinishing(false);
    }
  };

  // ── Change Plan ──
  const handleOpenChangePlan = () => {
    setChangePlanDialogOpen(true);
  };

  const handleChangePlan = async (planId) => {
    setChangingPlan(true);
    setActionError('');
    setActionSuccess('');
    try {
      const changed = await changeOrganizationPlan({ id, planId }).unwrap();
      setActionSuccess(changed?.message || 'Plan changed successfully');
      setChangePlanDialogOpen(false);
    } catch (err) {
      setActionError(refusalOf(err, 'Failed to change plan'));
    } finally {
      setChangingPlan(false);
    }
  };

  // Loading
  if (userLoading || !id) {
    return (
      <Page title="Organization Details">
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
          <CircularProgress />
        </Box>
      </Page>
    );
  }

  // Not owner
  if (!isOwner) {
    return (
      <Page title="Organization Details">
        <Container maxWidth="lg" sx={{ py: 4 }}>
          <MainCard>
            <Box sx={{ textAlign: 'center', py: 6 }}>
              <CrownOutlined style={{ fontSize: '4rem', color: theme.palette.warning.main, marginBottom: 16 }} />
              <Typography variant="h4" gutterBottom>Owner Access Required</Typography>
              <Typography variant="body1" sx={{
                color: "text.secondary"
              }}>
                This page is only accessible to platform owners.
              </Typography>
            </Box>
          </MainCard>
        </Container>
      </Page>
    );
  }

  return (
    <Page title={org ? `${org.title} - Organization` : 'Organization Details'}>
      <Container maxWidth="xl" sx={{ py: 3 }}>
        {/* Back button + header */}
        <Stack
          direction="row"
          spacing={2}
          sx={{
            alignItems: "center",
            mb: 3
          }}>
          <Button
            component={NextLink}
            href="/internal/organizations"
            startIcon={<ArrowLeftOutlined />}
            variant="text"
            color="inherit"
          >
            All Organizations
          </Button>
        </Stack>

        {/* Loading skeleton */}
        {loading && (
          <Stack spacing={2}>
            <Skeleton variant="rounded" height={60} />
            <Grid container spacing={2}>
              {[1, 2, 3, 4, 5, 6].map(i => (
                <Grid
                  key={i}
                  size={{
                    xs: 6,
                    sm: 4,
                    md: 2
                  }}>
                  <Skeleton variant="rounded" height={80} />
                </Grid>
              ))}
            </Grid>
            <Skeleton variant="rounded" height={400} />
          </Stack>
        )}

        {/* Error */}
        {error && !loading && (
          <MainCard>
            <Box sx={{ textAlign: 'center', py: 6 }}>
              <Typography variant="h5" color="error" gutterBottom>{error}</Typography>
              <Button variant="outlined" onClick={() => router.reload()} sx={{ mt: 2 }}>
                Retry
              </Button>
            </Box>
          </MainCard>
        )}

        {/* Content */}
        {org && !loading && (
          <>
            {/* Org header */}
            <MainCard sx={{ mb: 3 }}>
              <Stack
                direction="row"
                sx={{
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 2
                }}>
                <Stack direction="row" spacing={2} sx={{
                  alignItems: "center"
                }}>
                  {org.logoUrl ? (
                    <Box
                      component="img"
                      src={org.logoUrl}
                      alt={org.title}
                      sx={{ width: 56, height: 56, borderRadius: 1.5, objectFit: 'cover' }}
                    />
                  ) : (
                    <Box
                      sx={{
                        width: 56,
                        height: 56,
                        borderRadius: 1.5,
                        bgcolor: alpha(theme.palette.primary.main, 0.1),
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <BankOutlined style={{ fontSize: 28, color: theme.palette.primary.main }} />
                    </Box>
                  )}
                  <Box>
                    <Stack direction="row" spacing={1.5} sx={{
                      alignItems: "center"
                    }}>
                      <Typography variant="h4">{org.title}</Typography>
                      <StatusBadge status={org.status} />
                      {org.subscription && (
                        <PlanBadge planId={org.subscription.planId} planName={org.subscription.planName} />
                      )}
                    </Stack>
                    {org.description && (
                      <Typography
                        variant="body2"
                        sx={{
                          color: "text.secondary",
                          mt: 0.5
                        }}>
                        {org.description}
                      </Typography>
                    )}
                  </Box>
                </Stack>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  Created {new Date(org.createdAt).toLocaleDateString()}
                </Typography>
              </Stack>
            </MainCard>

            {/* Stat cards */}
            <Grid container spacing={2} sx={{ mb: 3 }}>
              <Grid
                size={{
                  xs: 6,
                  sm: 4,
                  md: 2
                }}>
                <StatCard
                  title="Members"
                  value={org.stats?.members || 0}
                  icon={<TeamOutlined style={{ fontSize: 20, color: theme.palette.primary.main }} />}
                  color="primary"
                />
              </Grid>
              <Grid
                size={{
                  xs: 6,
                  sm: 4,
                  md: 2
                }}>
                <StatCard
                  title="Sub-Orgs"
                  value={org.stats?.subOrganizations || 0}
                  icon={<ApartmentOutlined style={{ fontSize: 20, color: theme.palette.info.main }} />}
                  color="info"
                />
              </Grid>
              <Grid
                size={{
                  xs: 6,
                  sm: 4,
                  md: 2
                }}>
                <StatCard
                  title="Projects"
                  value={org.stats?.projects || 0}
                  icon={<ProjectOutlined style={{ fontSize: 20, color: theme.palette.success.main }} />}
                  color="success"
                />
              </Grid>
              <Grid
                size={{
                  xs: 6,
                  sm: 4,
                  md: 2
                }}>
                <StatCard
                  title="Courses"
                  value={org.stats?.courses || 0}
                  icon={<BookOutlined style={{ fontSize: 20, color: theme.palette.warning.main }} />}
                  color="warning"
                />
              </Grid>
              <Grid
                size={{
                  xs: 6,
                  sm: 4,
                  md: 2
                }}>
                <StatCard
                  title="Users"
                  value={org.stats?.users || 0}
                  icon={<UserOutlined style={{ fontSize: 20, color: theme.palette.secondary.main }} />}
                  color="secondary"
                />
              </Grid>
              <Grid
                size={{
                  xs: 6,
                  sm: 4,
                  md: 2
                }}>
                <StatCard
                  title="Instructors"
                  value={org.stats?.instructors || 0}
                  icon={<BarChartOutlined style={{ fontSize: 20, color: theme.palette.error.main }} />}
                  color="error"
                />
              </Grid>
            </Grid>

            {/* Tabs */}
            <MainCard>
              <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
                <Tabs
                  value={activeTab}
                  onChange={handleTabChange}
                  variant="scrollable"
                  scrollButtons="auto"
                >
                  <Tab label="Overview" icon={<BankOutlined />} iconPosition="start" {...a11yProps(0)} />
                  <Tab label="Users" icon={<TeamOutlined />} iconPosition="start" {...a11yProps(1)} />
                  <Tab label="Subscription & Billing" icon={<CreditCardOutlined />} iconPosition="start" {...a11yProps(2)} />
                  <Tab label="Sub-Organizations" icon={<ApartmentOutlined />} iconPosition="start" {...a11yProps(3)} />
                </Tabs>
              </Box>

              {/* ── Overview Tab ── */}
              <TabPanel value={activeTab} index={0}>
                <Grid container spacing={3}>
                  <Grid
                    size={{
                      xs: 12,
                      md: 6
                    }}>
                    <Typography variant="h6" sx={{ mb: 2 }}>Organization Info</Typography>
                    <CopyableId label="Organization ID" value={org.id} />
                    <CopyableId label="WorkOS Org ID" value={org.workosOrgId} />
                    <CopyableId label="Stripe Customer ID" value={org.subscription?.stripeCustomerId} />
                    <CopyableId label="Stripe Subscription ID" value={org.subscription?.stripeSubscriptionId} />

                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{
                        alignItems: "center",
                        mt: 2,
                        mb: 1
                      }}>
                      <Typography
                        variant="body2"
                        sx={{
                          color: "text.secondary",
                          minWidth: 160
                        }}>Status:</Typography>
                      <StatusBadge status={org.status} />
                    </Stack>
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{
                        alignItems: "center",
                        mb: 1
                      }}>
                      <Typography
                        variant="body2"
                        sx={{
                          color: "text.secondary",
                          minWidth: 160
                        }}>Type:</Typography>
                      <Typography variant="body2">{org.type || 'N/A'}</Typography>
                    </Stack>
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{
                        alignItems: "center",
                        mb: 1
                      }}>
                      <Typography
                        variant="body2"
                        sx={{
                          color: "text.secondary",
                          minWidth: 160
                        }}>Created:</Typography>
                      <Typography variant="body2">{new Date(org.createdAt).toLocaleString()}</Typography>
                    </Stack>
                  </Grid>
                  <Grid
                    size={{
                      xs: 12,
                      md: 6
                    }}>
                    {/* Deactivation / reactivation metadata */}
                    {org.info?.deactivatedAt && (
                      <Alert severity={org.status === 'inactive' ? 'error' : 'info'} sx={{ mb: 2 }}>
                        <Typography variant="body2">
                          <strong>Deactivated:</strong> {new Date(org.info.deactivatedAt).toLocaleString()}
                          {org.info.deactivatedUserCount !== undefined && ` (${org.info.deactivatedUserCount} users affected)`}
                        </Typography>
                        {org.info.reactivatedAt && (
                          <Typography variant="body2" sx={{ mt: 0.5 }}>
                            <strong>Reactivated:</strong> {new Date(org.info.reactivatedAt).toLocaleString()}
                          </Typography>
                        )}
                        <Typography variant="body2" sx={{ mt: 0.5 }}>
                          Reactivating an organization does not switch its people back on. Switch them on one by one on the Users tab.
                        </Typography>
                      </Alert>
                    )}

                    {actionError && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError('')}>{actionError}</Alert>}
                    {actionSuccess && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setActionSuccess('')}>{actionSuccess}</Alert>}

                    {leftToDeactivate(org).length > 0 && (
                      <Alert severity="warning" sx={{ mb: 2 }}>
                        <Typography variant="body2" sx={{ mb: 1 }}>
                          This deactivation is not finished: {leftToDeactivate(org).join(' and ')}.
                        </Typography>
                        <Button
                          variant="contained"
                          color="warning"
                          size="small"
                          onClick={handleFinishDeactivation}
                          disabled={finishing}
                          startIcon={finishing ? <CircularProgress size={16} /> : null}
                        >
                          {finishing ? 'Finishing...' : 'Finish the deactivation'}
                        </Button>
                      </Alert>
                    )}

                    {stripeWarning(org) && (
                      <Alert severity={stripeWarning(org).severity} sx={{ mb: 2 }}>
                        <Typography variant="body2">{stripeWarning(org).text}</Typography>
                      </Alert>
                    )}

                    {org.subscription && (
                      <>
                        <Typography variant="h6" sx={{ mb: 2 }}>Subscription Summary</Typography>
                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{
                            alignItems: "center",
                            mb: 1
                          }}>
                          <Typography
                            variant="body2"
                            sx={{
                              color: "text.secondary",
                              minWidth: 140
                            }}>Plan:</Typography>
                          <PlanBadge planId={org.subscription.planId} planName={org.subscription.planName} />
                        </Stack>
                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{
                            alignItems: "center",
                            mb: 1
                          }}>
                          <Typography
                            variant="body2"
                            sx={{
                              color: "text.secondary",
                              minWidth: 140
                            }}>Status:</Typography>
                          <Chip
                            size="small"
                            label={org.subscription.status || 'unknown'}
                            color={org.subscription.status === 'active' ? 'success' : org.subscription.status === 'trialing' ? 'info' : 'default'}
                            variant="outlined"
                          />
                        </Stack>
                        {org.subscription.trialEnd && (
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{
                              alignItems: "center",
                              mb: 1
                            }}>
                            <Typography
                              variant="body2"
                              sx={{
                                color: "text.secondary",
                                minWidth: 140
                              }}>Trial Ends:</Typography>
                            <Typography variant="body2">{new Date(org.subscription.trialEnd).toLocaleDateString()}</Typography>
                          </Stack>
                        )}
                        {org.subscription.currentPeriodEnd && (
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{
                              alignItems: "center",
                              mb: 1
                            }}>
                            <Typography
                              variant="body2"
                              sx={{
                                color: "text.secondary",
                                minWidth: 140
                              }}>Period Ends:</Typography>
                            <Typography variant="body2">{new Date(org.subscription.currentPeriodEnd).toLocaleDateString()}</Typography>
                          </Stack>
                        )}
                        {org.subscription.canceledAt && (
                          <Stack
                            direction="row"
                            spacing={1}
                            sx={{
                              alignItems: "center",
                              mb: 1
                            }}>
                            <Typography
                              variant="body2"
                              sx={{
                                color: "text.secondary",
                                minWidth: 140
                              }}>Canceled:</Typography>
                            <Typography variant="body2" color="error">{new Date(org.subscription.canceledAt).toLocaleString()}</Typography>
                          </Stack>
                        )}
                        <ReactivateSubscription org={org} busy={reactivatingSubscription} onReactivate={handleReactivateSubscription} />
                      </>
                    )}
                  </Grid>
                </Grid>
              </TabPanel>

              {/* ── Users Tab ── */}
              <TabPanel value={activeTab} index={1}>
                <Typography variant="h6" sx={{ mb: 2 }}>
                  Members ({org.members?.length || 0})
                </Typography>

                {actionError && (
                  <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError('')}>
                    {actionError}
                  </Alert>
                )}
                {actionSuccess && (
                  <Alert severity="success" sx={{ mb: 2 }} onClose={() => setActionSuccess('')}>
                    {actionSuccess}
                  </Alert>
                )}

                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Name</TableCell>
                        <TableCell>Email</TableCell>
                        <TableCell>Role</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell>Sub-Organization</TableCell>
                        <TableCell>WorkOS User ID</TableCell>
                        <TableCell>Joined</TableCell>
                        <TableCell>Last Login</TableCell>
                        <TableCell align="center">Actions</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {!org.members?.length ? (
                        <TableRow>
                          <TableCell colSpan={9} align="center" sx={{ py: 4 }}>
                            <Typography sx={{
                              color: "text.secondary"
                            }}>No members found</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        org.members.map((member) => (
                          <TableRow key={member.id || member.email}>
                            <TableCell>
                              <Typography variant="body2">
                                {member.firstName && member.lastName
                                  ? `${member.firstName} ${member.lastName}`
                                  : member.name || '—'}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Typography variant="body2">{member.email}</Typography>
                            </TableCell>
                            <TableCell>
                              {member.status === 'no_membership' ? (
                                <Chip
                                  size="small"
                                  label="No membership"
                                  color="warning"
                                  variant="outlined"
                                />
                              ) : (
                                <Chip
                                  size="small"
                                  label={member.role || 'member'}
                                  color={member.role === 'owner' ? 'warning' : member.role === 'admin' ? 'primary' : 'default'}
                                  variant="outlined"
                                />
                              )}
                            </TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={member.isActive ? 'Active' : 'Inactive'}
                                color={member.isActive ? 'success' : 'error'}
                                variant="outlined"
                              />
                              {member.isActive && member.status === 'inactive' && (
                                <Chip size="small" label="Off in this organization" color="warning" variant="outlined" sx={{ ml: 0.5 }} />
                              )}
                            </TableCell>
                            <TableCell>
                              <Typography variant="body2" sx={{
                                color: "text.secondary"
                              }}>
                                {member.subOrganization?.title || '—'}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
                                {member.workosUserId ? `${member.workosUserId.slice(0, 16)}...` : '—'}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Typography variant="body2" sx={{
                                color: "text.secondary"
                              }}>
                                {member.createdAt ? new Date(member.createdAt).toLocaleDateString() : '—'}
                              </Typography>
                            </TableCell>
                            <TableCell>
                              <Typography variant="body2" sx={{
                                color: "text.secondary"
                              }}>
                                {member.lastSignInAt ? new Date(member.lastSignInAt).toLocaleDateString() : '—'}
                              </Typography>
                            </TableCell>
                            <TableCell align="center">
                              <Stack direction="row" spacing={0.5} sx={{
                                justifyContent: "center"
                              }}>
                                {actionLoading === member.id ? (
                                  <CircularProgress size={20} />
                                ) : (
                                  <>
                                    <Tooltip title="Edit User">
                                      <IconButton size="small" onClick={() => handleEditOpen(member)}>
                                        <EditOutlined style={{ fontSize: 16 }} />
                                      </IconButton>
                                    </Tooltip>
                                    <Tooltip title={REMOVAL[member.whenRemoved]?.tooltip || 'Delete User'}>
                                      <span>
                                        <IconButton
                                          size="small"
                                          color="error"
                                          aria-label={REMOVAL[member.whenRemoved]?.tooltip || 'Delete User'}
                                          disabled={member.whenRemoved === 'refused'}
                                          onClick={() => handleDeleteOpen(member)}
                                        >
                                          <DeleteOutlined style={{ fontSize: 16 }} />
                                        </IconButton>
                                      </span>
                                    </Tooltip>
                                  </>
                                )}
                              </Stack>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>

              {/* ── Subscription & Billing Tab ── */}
              <TabPanel value={activeTab} index={2}>
                {actionError && (
                  <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError('')}>
                    {actionError}
                  </Alert>
                )}
                {actionSuccess && (
                  <Alert severity="success" sx={{ mb: 2 }} onClose={() => setActionSuccess('')}>
                    {actionSuccess}
                  </Alert>
                )}
                {!org.subscription ? (
                  <Alert severity="info">This organization has no subscription.</Alert>
                ) : (
                  <Grid container spacing={3}>
                    <Grid
                      size={{
                        xs: 12,
                        md: 5
                      }}>
                      <Typography variant="h6" sx={{ mb: 2 }}>Subscription Details</Typography>
                      <Stack spacing={1.5}>
                        <Stack direction="row" spacing={1} sx={{
                          alignItems: "center"
                        }}>
                          <Typography
                            variant="body2"
                            sx={{
                              color: "text.secondary",
                              minWidth: 160
                            }}>Plan:</Typography>
                          <PlanBadge planId={org.subscription.planId} planName={org.subscription.planName} />
                        </Stack>
                        <Stack direction="row" spacing={1} sx={{
                          alignItems: "center"
                        }}>
                          <Typography
                            variant="body2"
                            sx={{
                              color: "text.secondary",
                              minWidth: 160
                            }}>Status:</Typography>
                          <Chip
                            size="small"
                            label={org.subscription.status}
                            color={org.subscription.status === 'active' ? 'success' : org.subscription.status === 'trialing' ? 'info' : 'default'}
                            variant="outlined"
                          />
                        </Stack>
                        <CopyableId label="Stripe Customer ID" value={org.subscription.stripeCustomerId} />
                        <CopyableId label="Stripe Sub ID" value={org.subscription.stripeSubscriptionId} />
                        {org.subscription.trialStart && (
                          <Stack direction="row" spacing={1}>
                            <Typography
                              variant="body2"
                              sx={{
                                color: "text.secondary",
                                minWidth: 160
                              }}>Trial Period:</Typography>
                            <Typography variant="body2">
                              {new Date(org.subscription.trialStart).toLocaleDateString()} — {new Date(org.subscription.trialEnd).toLocaleDateString()}
                            </Typography>
                          </Stack>
                        )}
                        {org.subscription.currentPeriodStart && (
                          <Stack direction="row" spacing={1}>
                            <Typography
                              variant="body2"
                              sx={{
                                color: "text.secondary",
                                minWidth: 160
                              }}>Billing Period:</Typography>
                            <Typography variant="body2">
                              {new Date(org.subscription.currentPeriodStart).toLocaleDateString()} — {new Date(org.subscription.currentPeriodEnd).toLocaleDateString()}
                            </Typography>
                          </Stack>
                        )}
                        {org.subscription.canceledAt && (
                          <Stack direction="row" spacing={1}>
                            <Typography
                              variant="body2"
                              sx={{
                                color: "text.secondary",
                                minWidth: 160
                              }}>Canceled At:</Typography>
                            <Typography variant="body2" color="error">
                              {new Date(org.subscription.canceledAt).toLocaleString()}
                            </Typography>
                          </Stack>
                        )}
                        <ReactivateSubscription org={org} busy={reactivatingSubscription} onReactivate={handleReactivateSubscription} />
                        {['active', 'trialing'].includes(org.subscription.status) && (
                          <Button
                            variant="outlined"
                            color="primary"
                            size="small"
                            onClick={handleOpenChangePlan}
                            startIcon={<EditOutlined />}
                            sx={{ mt: 2 }}
                          >
                            Change Plan
                          </Button>
                        )}
                      </Stack>
                    </Grid>
                    <Grid
                      size={{
                        xs: 12,
                        md: 7
                      }}>
                      <Typography variant="h6" sx={{ mb: 2 }}>
                        Invoices ({org.invoices?.length || 0})
                      </Typography>
                      {!org.invoices?.length ? (
                        <Alert severity="info">No invoices found.</Alert>
                      ) : (
                        <TableContainer component={Paper} variant="outlined">
                          <Table size="small">
                            <TableHead>
                              <TableRow>
                                <TableCell>Date</TableCell>
                                <TableCell>Description</TableCell>
                                <TableCell align="right">Amount</TableCell>
                                <TableCell>Status</TableCell>
                                <TableCell align="center">Actions</TableCell>
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {org.invoices.map((inv) => (
                                <TableRow key={inv.id}>
                                  <TableCell>
                                    <Typography variant="body2">
                                      {new Date(inv.created).toLocaleDateString()}
                                    </Typography>
                                  </TableCell>
                                  <TableCell>
                                    <Typography variant="body2">{inv.description}</Typography>
                                  </TableCell>
                                  <TableCell align="right">
                                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                      ${inv.amount?.toFixed(2)} {inv.currency}
                                    </Typography>
                                  </TableCell>
                                  <TableCell>
                                    <Chip
                                      size="small"
                                      label={inv.status}
                                      color={inv.status === 'paid' ? 'success' : inv.status === 'open' ? 'warning' : 'default'}
                                      variant="outlined"
                                    />
                                  </TableCell>
                                  <TableCell align="center">
                                    <Stack direction="row" spacing={0.5} sx={{
                                      justifyContent: "center"
                                    }}>
                                      {inv.invoicePdf && (
                                        <Tooltip title="Download PDF">
                                          <IconButton
                                            size="small"
                                            component="a"
                                            href={inv.invoicePdf}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                          >
                                            <DownloadOutlined style={{ fontSize: 16 }} />
                                          </IconButton>
                                        </Tooltip>
                                      )}
                                      {inv.hostedInvoiceUrl && (
                                        <Tooltip title="View in Stripe">
                                          <IconButton
                                            size="small"
                                            component="a"
                                            href={inv.hostedInvoiceUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                          >
                                            <LinkOutlined style={{ fontSize: 16 }} />
                                          </IconButton>
                                        </Tooltip>
                                      )}
                                    </Stack>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                    </Grid>
                  </Grid>
                )}

                {/* Subscription History */}
                {org.subscription?.history?.length > 0 && (
                  <Box sx={{ mt: 4 }}>
                    <Typography variant="h6" sx={{ mb: 2 }}>Subscription History</Typography>
                    <TableContainer component={Paper} variant="outlined">
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Date</TableCell>
                            <TableCell>Event</TableCell>
                            <TableCell>From</TableCell>
                            <TableCell>To</TableCell>
                            <TableCell>Reason</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {org.subscription.history.map((h, i) => (
                            <TableRow key={h.id || i}>
                              <TableCell>
                                <Typography variant="body2">
                                  {new Date(h.changedAt).toLocaleString()}
                                </Typography>
                              </TableCell>
                              <TableCell>
                                <Chip size="small" label={h.eventType} variant="outlined" />
                              </TableCell>
                              <TableCell>
                                <Typography variant="body2" sx={{
                                  color: "text.secondary"
                                }}>{h.fromStatus || '—'}</Typography>
                              </TableCell>
                              <TableCell>
                                <Typography variant="body2">{h.toStatus || '—'}</Typography>
                              </TableCell>
                              <TableCell>
                                <Typography variant="body2" sx={{
                                  color: "text.secondary"
                                }}>{h.reason || '—'}</Typography>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  </Box>
                )}
              </TabPanel>

              {/* ── Sub-Organizations Tab ── */}
              <TabPanel value={activeTab} index={3}>
                <Typography variant="h6" sx={{ mb: 2 }}>
                  Sub-Organizations ({org.subOrganizations?.length || 0})
                </Typography>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Name</TableCell>
                        <TableCell align="center">Projects</TableCell>
                        <TableCell align="center">Users</TableCell>
                        <TableCell align="center">Instructors</TableCell>
                        <TableCell align="center">Courses</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {!org.subOrganizations?.length ? (
                        <TableRow>
                          <TableCell colSpan={5} align="center" sx={{ py: 4 }}>
                            <Typography sx={{
                              color: "text.secondary"
                            }}>No sub-organizations found</Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        org.subOrganizations.map((so) => (
                          <TableRow key={so.id}>
                            <TableCell>
                              <Stack direction="row" spacing={1} sx={{
                                alignItems: "center"
                              }}>
                                <ApartmentOutlined style={{ fontSize: 16, color: theme.palette.info.main }} />
                                <Typography variant="body2">{so.title}</Typography>
                              </Stack>
                            </TableCell>
                            <TableCell align="center">
                              <Chip size="small" label={so.stats?.projects || 0} variant="outlined" />
                            </TableCell>
                            <TableCell align="center">
                              <Chip size="small" label={so.stats?.users || 0} variant="outlined" />
                            </TableCell>
                            <TableCell align="center">
                              <Chip size="small" label={so.stats?.instructors || 0} variant="outlined" />
                            </TableCell>
                            <TableCell align="center">
                              <Chip size="small" label={so.stats?.courses || 0} variant="outlined" />
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
              </TabPanel>
            </MainCard>
          </>
        )}
        {/* ── Change Plan Dialog ── */}
        <Dialog
          open={changePlanDialogOpen}
          onClose={() => !changingPlan && setChangePlanDialogOpen(false)}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>Change Subscription Plan</DialogTitle>
          <DialogContent>
            {actionError && (
              <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError('')}>
                {actionError}
              </Alert>
            )}
            {plansLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                <CircularProgress />
              </Box>
            ) : (
              <Stack spacing={2} sx={{ mt: 1 }}>
                {plans.map((plan) => {
                  const isCurrent = plan.planId === org?.subscription?.planId;
                  const iconMap = {
                    enterprise: <CrownOutlined style={{ fontSize: 24 }} />,
                    professional: <StarOutlined style={{ fontSize: 24 }} />,
                    essential: <RocketOutlined style={{ fontSize: 24 }} />
                  };
                  return (
                    <Paper
                      key={plan.planId}
                      variant="outlined"
                      sx={{
                        p: 2,
                        borderColor: isCurrent ? 'primary.main' : 'divider',
                        borderWidth: isCurrent ? 2 : 1,
                        opacity: changingPlan && !isCurrent ? 0.6 : 1
                      }}
                    >
                      <Stack
                        direction="row"
                        sx={{
                          alignItems: "center",
                          justifyContent: "space-between"
                        }}>
                        <Stack direction="row" spacing={2} sx={{
                          alignItems: "center"
                        }}>
                          <Box
                            sx={{
                              p: 1,
                              borderRadius: 1,
                              bgcolor: alpha(theme.palette.primary.main, 0.1)
                            }}
                          >
                            {iconMap[plan.planId] || iconMap.essential}
                          </Box>
                          <Box>
                            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                              {plan.name}
                            </Typography>
                            <Typography variant="body2" sx={{
                              color: "text.secondary"
                            }}>
                              {plan.description || `${plan.planId} plan`}
                            </Typography>
                          </Box>
                        </Stack>
                        {isCurrent ? (
                          <Chip label="Current Plan" color="primary" size="small" variant="outlined" />
                        ) : (
                          <Button
                            variant="contained"
                            size="small"
                            onClick={() => handleChangePlan(plan.planId)}
                            disabled={changingPlan}
                            startIcon={changingPlan ? <CircularProgress size={14} /> : null}
                          >
                            {changingPlan ? 'Changing...' : 'Select'}
                          </Button>
                        )}
                      </Stack>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setChangePlanDialogOpen(false)} disabled={changingPlan}>
              Cancel
            </Button>
          </DialogActions>
        </Dialog>

        {/* ── Edit User Dialog ── */}
        <Dialog
          open={editDialog.open}
          onClose={() => !actionLoading && setEditDialog({ open: false, member: null })}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>
            Edit User: {editDialog.member?.name || editDialog.member?.email}
          </DialogTitle>
          <DialogContent>
            <Grid container spacing={2} sx={{ mt: 1 }}>
              {actionError && (
                <Grid size={12}>
                  <Alert severity="error">{actionError}</Alert>
                </Grid>
              )}
              <Grid
                size={{
                  xs: 12,
                  sm: 6
                }}>
                <TextField
                  fullWidth
                  label="First Name"
                  value={editForm.firstName}
                  onChange={(e) => setEditForm(prev => ({ ...prev, firstName: e.target.value }))}
                />
              </Grid>
              <Grid
                size={{
                  xs: 12,
                  sm: 6
                }}>
                <TextField
                  fullWidth
                  label="Last Name"
                  value={editForm.lastName}
                  onChange={(e) => setEditForm(prev => ({ ...prev, lastName: e.target.value }))}
                />
              </Grid>
              <Grid size={12}>
                <FormControl fullWidth>
                  <InputLabel>Sub-Organization</InputLabel>
                  <Select
                    value={editForm.sub_organizationId}
                    label="Sub-Organization"
                    onChange={(e) => setEditForm(prev => ({ ...prev, sub_organizationId: e.target.value }))}
                  >
                    <MenuItem value="">
                      <em>None</em>
                    </MenuItem>
                    {org?.subOrganizations?.map((so) => (
                      <MenuItem key={so.id} value={so.id}>
                        {so.title}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid size={12}>
                <FormControlLabel
                  control={
                    <Switch
                      checked={editForm.isActive}
                      onChange={(e) => setEditForm(prev => ({ ...prev, isActive: e.target.checked, isSwitched: true }))}
                      color="success"
                    />
                  }
                  label={editForm.isActive ? 'Active' : 'Inactive'}
                />
                <FormHelperText>
                  This switches the whole account, in every organization. Once it is off, it can only be switched on again here.
                  {editDialog.member?.isActive === false && ' It is off already. To make sure that nobody else can switch it on, switch it on and off here, then save.'}
                  {editDialog.member?.status === 'inactive' && ' The membership in this organization is switched off as well; an admin of the organization can switch it on again.'}
                </FormHelperText>
              </Grid>
            </Grid>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button
              onClick={() => setEditDialog({ open: false, member: null })}
              disabled={!!actionLoading}
            >
              Cancel
            </Button>
            <Button
              variant="contained"
              onClick={handleEditSave}
              disabled={!!actionLoading}
              startIcon={actionLoading ? <CircularProgress size={16} /> : <SaveOutlined />}
            >
              {actionLoading ? 'Saving...' : 'Save'}
            </Button>
          </DialogActions>
        </Dialog>

        {/* ── Delete User Confirmation Dialog ── */}
        <Dialog
          open={deleteDialog.open}
          onClose={() => setDeleteDialog(({ member }) => ({ open: false, member }))}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle sx={{ color: 'error.main' }}>
            <DeleteOutlined style={{ marginRight: 8 }} />
            {removal.title}
          </DialogTitle>
          <DialogContent>
            <Alert severity={removal.severity} sx={{ mb: 2 }}>
              {removal.text}
            </Alert>
            <Typography variant="body2" sx={{ mb: 1 }}>
              <strong>Name:</strong> {deleteDialog.member?.name || `${deleteDialog.member?.firstName || ''} ${deleteDialog.member?.lastName || ''}`.trim() || '—'}
            </Typography>
            <Typography variant="body2" sx={{ mb: 1 }}>
              <strong>Email:</strong> {deleteDialog.member?.email}
            </Typography>
            <Typography variant="body2" sx={{ mb: 2 }}>
              <strong>WorkOS ID:</strong> {deleteDialog.member?.workosUserId || 'None'}
            </Typography>
            <Typography variant="body2" sx={{ mb: 1 }}>
              Type the user&apos;s email <strong>{deleteDialog.member?.email}</strong> to confirm:
            </Typography>
            <TextField
              fullWidth
              placeholder={deleteDialog.member?.email}
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              autoFocus
            />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setDeleteDialog(({ member }) => ({ open: false, member }))}>
              Cancel
            </Button>
            <Button
              variant="contained"
              color="error"
              onClick={handleConfirmDelete}
              disabled={deleteConfirmText !== deleteDialog.member?.email}
              startIcon={<DeleteOutlined />}
            >
              {removal.button}
            </Button>
          </DialogActions>
        </Dialog>
      </Container>
    </Page>
  );
};

OrganizationDetailPage.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default OrganizationDetailPage;
