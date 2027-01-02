import { useState, useEffect } from 'react';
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
  DialogContentText,
  DialogTitle,
  Grid,
  IconButton,
  InputAdornment,
  Paper,
  Snackbar,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TableSortLabel,
  TextField,
  Tooltip,
  Typography,
  alpha,
  useTheme
} from '@mui/material';

// icons
import {
  SearchOutlined,
  ReloadOutlined,
  ApartmentOutlined,
  TeamOutlined,
  ProjectOutlined,
  BookOutlined,
  CrownOutlined,
  StarOutlined,
  RocketOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  BankOutlined,
  StopOutlined,
  EyeOutlined
} from '@ant-design/icons';

// project imports
import Layout from 'layout';
import Page from 'components/Page';
import MainCard from 'components/MainCard';
import useUser from 'hooks/useUser';
import { useGetOwnerOrganizationsQuery, useSetOrganizationStatusMutation, useDeleteOrganizationMutation, EACH_TIME } from 'store/api/ownerConsoleApi';
import { refusalOf } from 'store/api/organizationApi';
import usePeopleCount from 'sections/internal/usePeopleCount';
import { outcome, whenDeletedLines, whenOffLines } from 'lib/organization/peopleWords';

// ==============================|| STAT CARD ||============================== //

const NO_STATS = { totalOrganizations: 0, activeSubscriptions: 0, deactivatedOrganizations: 0 };

const StatCard = ({ title, value, icon, color = 'primary', subtitle }) => {
  const theme = useTheme();

  return (
    <Card
      sx={{
        borderLeft: `4px solid ${theme.palette[color].main}`,
        height: '100%'
      }}
    >
      <CardContent>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between"
          }}>
          <Box>
            <Typography variant="h3" sx={{ mb: 0.5 }}>
              {value}
            </Typography>
            <Typography variant="body2" sx={{
              color: "text.secondary"
            }}>
              {title}
            </Typography>
            {subtitle && (
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {subtitle}
              </Typography>
            )}
          </Box>
          <Box
            sx={{
              p: 1.5,
              borderRadius: 2,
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
  const planConfig = {
    enterprise: { color: 'warning', icon: <CrownOutlined /> },
    professional: { color: 'primary', icon: <StarOutlined /> },
    essential: { color: 'default', icon: <RocketOutlined /> }
  };

  const config = planConfig[planId] || planConfig.essential;

  return (
    <Chip
      size="small"
      label={planName || planId || 'No Plan'}
      color={config.color}
      icon={config.icon}
      variant="filled"
    />
  );
};

// ==============================|| STATUS BADGE ||============================== //

const StatusBadge = ({ status }) => {
  if (status === 'active' || !status) {
    return (
      <Chip
        size="small"
        label="Active"
        color="success"
        icon={<CheckCircleOutlined />}
        variant="outlined"
      />
    );
  }
  if (status === 'inactive') {
    return (
      <Chip
        size="small"
        label="Inactive"
        color="error"
        icon={<StopOutlined />}
        variant="outlined"
      />
    );
  }
  return (
    <Chip
      size="small"
      label={status}
      color="default"
      icon={<CloseCircleOutlined />}
      variant="outlined"
    />
  );
};

// ==============================|| PEOPLE PER ROLE ||============================== //

const roleLabel = ({ role, signInOnly, signedInAs, people }) => {
  if (signedInAs) return `No role (signed in as ${signedInAs}): ${people}`;
  if (signInOnly) return `By sign-in only: ${role} ${people}`;
  return `${role ?? 'No role'}: ${people}`;
};

// ==============================|| ORGANIZATIONS PER BILLING STATE ||============================== //

const BILLING_LABELS = {
  active: 'Active',
  trialing: 'Trial',
  past_due: 'Past due',
  unpaid: 'Unpaid',
  paused: 'Paused',
  incomplete: 'Incomplete',
  canceled: 'Canceled',
  suspended: 'Suspended'
};

const billingLabel = ({ status, atStripe, organizations }) => {
  if (status === null) return `No subscription: ${organizations}`;
  if (atStripe !== false) return `${BILLING_LABELS[status] ?? status}: ${organizations}`;
  return `${status === 'active' ? 'Active without a payment at Stripe' : 'Trial without a card'}: ${organizations}`;
};

/** A list of counts as chips. The ones that need a look are orange */
const CountChips = ({ rows, labelOf, needsLook }) => {
  if (!rows?.length) {
    return (
      <Typography variant="body2" sx={{
        color: "text.secondary"
      }}>
        {rows ? '—' : 'Not available'}
      </Typography>
    );
  }
  return (
    <Stack
      direction="row"
      sx={{
        flexWrap: "wrap",
        gap: 0.5
      }}>
      {rows.map((row) => (
        <Chip key={labelOf(row)} size="small" label={labelOf(row)} color={needsLook(row) ? 'warning' : 'default'} variant="outlined" />
      ))}
    </Stack>
  );
};

const RoleCounts = ({ roles }) => <CountChips rows={roles} labelOf={roleLabel} needsLook={({ role }) => !role} />;

const BillingCounts = ({ billing }) => (
  <CountChips rows={billing} labelOf={billingLabel} needsLook={({ status, atStripe }) => status === null || atStripe === false} />
);

// ==============================|| INTERNAL - ORGANIZATIONS PAGE ||============================== //

const InternalOrganizationsPage = () => {
  const theme = useTheme();
  const router = useRouter();
  const { user, isLoading: userLoading, isAuthenticated } = useUser();

  // State
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  // Counted when the page opens or after a change, and kept while searching, sorting or paging
  const [counting, setCounting] = useState(true);
  const [counts, setCounts] = useState({ roles: null, billing: null });
  const { roles, billing } = counts;

  const [setOrganizationStatus] = useSetOrganizationStatusMutation();
  const [deleteOrganization] = useDeleteOrganizationMutation();

  // Action state
  const [actionLoading, setActionLoading] = useState(null);
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'success' });

  // Deactivation dialog
  const [statusDialog, setStatusDialog] = useState({ open: false, org: null, action: null });

  // Delete dialog
  const [deleteDialog, setDeleteDialog] = useState({ open: false, org: null });
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // Who the open window is about to switch off or delete
  const peopleOfOrg = deleteDialog.org ?? (statusDialog.action === 'deactivate' ? statusDialog.org : null);
  const { counts: peopleCounts, failed: peopleFailed } = usePeopleCount(peopleOfOrg?.id);
  const peopleItems = (counts, lines) => (
    counts ? lines(counts).map((line) => <li key={line}>{line}</li>) : <li>{peopleFailed ? 'The people could not be counted. Close this window and try again.' : 'Counting the people…'}</li>
  );

  // Check if current user is owner
  const isOwner = user?.isPlatformAdmin === true;

  // A page of organizations, asked each time the page opens and each time the page, sort or search changes
  const answer = useGetOwnerOrganizationsQuery({
    page: (page + 1).toString(),
    limit: rowsPerPage.toString(),
    sortBy,
    sortOrder,
    search: search || undefined,
    countRoles: counting ? 'true' : undefined,
    countBilling: counting ? 'true' : undefined
  }, { ...EACH_TIME, skip: !isAuthenticated || !isOwner });
  // The last page answered stays while the next one is asked for, as before
  const organizations = answer.data?.organizations ?? [];
  const totalCount = answer.data?.pagination?.total ?? 0;
  const stats = answer.data?.stats ?? NO_STATS;
  const loading = answer.isFetching || answer.isUninitialized;
  const error = answer.error && !answer.isFetching ? refusalOf(answer.error, 'Failed to fetch organizations') : '';
  useEffect(() => {
    if (answer.currentData?.roles || answer.currentData?.billing) setCounts({ roles: answer.currentData.roles, billing: answer.currentData.billing });
  }, [answer.currentData]);
  const showOnly = () => setCounting(false);
  // After a change: the same page again, counted again
  const askAgainCounted = () => (counting ? answer.refetch() : setCounting(true));

  // Handle sort
  const handleSort = (field) => {
    showOnly();
    if (sortBy === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortOrder('asc');
    }
    setPage(0);
  };

  // Handle search
  const handleSearchChange = (event) => {
    showOnly();
    setSearch(event.target.value);
    setPage(0);
  };

  // Handle pagination
  const handleChangePage = (event, newPage) => {
    showOnly();
    setPage(newPage);
  };

  const handleChangeRowsPerPage = (event) => {
    showOnly();
    setRowsPerPage(parseInt(event.target.value, 10));
    setPage(0);
  };

  // ── Status toggle ──
  const handleToggleStatus = (org) => {
    const isCurrentlyActive = org.status === 'active' || !org.status;
    setStatusDialog({
      open: true,
      org,
      action: isCurrentlyActive ? 'deactivate' : 'reactivate'
    });
  };

  const handleConfirmStatusChange = async () => {
    const { org, action } = statusDialog;
    setStatusDialog({ open: false, org: null, action: null });
    setActionLoading(org.id);

    try {
      const saved = await setOrganizationStatus({ id: org.id, isActive: action === 'reactivate' }).unwrap();
      const response = { data: saved };

      setSnackbar({
        open: true,
        message: action === 'deactivate'
          ? [`"${org.title}" deactivated.`, outcome(response.data.affectedUsers, response.data.stayed, 'switched off'), response.data.warning].filter(Boolean).join(' ')
          : `"${org.title}" reactivated. Users remain deactivated.`,
        severity: response.data.warning && action === 'deactivate' ? 'warning' : 'success'
      });

      askAgainCounted();
    } catch (err) {
      setSnackbar({
        open: true,
        message: refusalOf(err, `Failed to ${action} organization`),
        severity: 'error'
      });
    } finally {
      setActionLoading(null);
    }
  };

  // ── Hard delete ──
  const handleDeleteClick = (org) => {
    setDeleteDialog({ open: true, org });
    setDeleteConfirmText('');
  };

  const handleConfirmDelete = async () => {
    const { org } = deleteDialog;
    setDeleteDialog({ open: false, org: null });
    setDeleteConfirmText('');
    setActionLoading(org.id);

    try {
      const response = { data: await deleteOrganization({ id: org.id, confirmTitle: org.title }).unwrap() };

      setSnackbar({
        open: true,
        message: [`"${org.title}" permanently deleted.`, outcome(response.data.deleted.members, response.data.deleted.stayed, 'deleted'), response.data.warning].filter(Boolean).join(' '),
        severity: response.data.warning ? 'warning' : 'success'
      });

      askAgainCounted();
    } catch (err) {
      setSnackbar({
        open: true,
        message: refusalOf(err, 'Failed to delete organization'),
        severity: 'error'
      });
      // A deletion that stopped has switched it off
      askAgainCounted();
    } finally {
      setActionLoading(null);
    }
  };

  // Loading state
  if (userLoading) {
    return (
      <Page title="All Organizations">
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
          <CircularProgress />
        </Box>
      </Page>
    );
  }

  // Not owner
  if (!isOwner) {
    return (
      <Page title="All Organizations">
        <Container maxWidth="lg" sx={{ py: 4 }}>
          <MainCard>
            <Box sx={{ textAlign: 'center', py: 6 }}>
              <CrownOutlined style={{ fontSize: '4rem', color: theme.palette.warning.main, marginBottom: 16 }} />
              <Typography variant="h4" gutterBottom>
                Owner Access Required
              </Typography>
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
    <Page title="All Organizations">
      <Container maxWidth="xl" sx={{ py: 3 }}>
        {/* Stats Cards */}
        <Grid container spacing={3} sx={{ mb: 3 }}>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <StatCard
              title="Total Organizations"
              value={stats.totalOrganizations || 0}
              icon={<BankOutlined style={{ fontSize: 24, color: theme.palette.primary.main }} />}
              color="primary"
            />
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <StatCard
              title="Active Subscriptions"
              value={stats.activeSubscriptions || 0}
              icon={<CheckCircleOutlined style={{ fontSize: 24, color: theme.palette.success.main }} />}
              color="success"
            />
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <StatCard
              title="Deactivated"
              value={stats.deactivatedOrganizations || 0}
              icon={<StopOutlined style={{ fontSize: 24, color: theme.palette.error.main }} />}
              color="error"
            />
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <StatCard
              title="Total Projects"
              value={organizations.reduce((acc, org) => acc + (org.stats?.projects || 0), 0)}
              icon={<ProjectOutlined style={{ fontSize: 24, color: theme.palette.info.main }} />}
              color="info"
            />
          </Grid>
        </Grid>

        {/* Main Card */}
        <MainCard
          title="All Organizations"
          secondary={
            <Button
              variant="outlined"
              startIcon={<ReloadOutlined />}
              onClick={askAgainCounted}
              disabled={loading}
            >
              Refresh
            </Button>
          }
        >
          {/* Filters */}
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid
              size={{
                xs: 12,
                sm: 6,
                md: 4
              }}>
              <TextField
                fullWidth
                placeholder="Search organizations..."
                value={search}
                onChange={handleSearchChange}
                slotProps={{
                  input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchOutlined />
                    </InputAdornment>
                  )
                  }
                }}
              />
            </Grid>
          </Grid>

          {/* Error Alert */}
          {error && (
            <Typography color="error" sx={{ mb: 2 }}>
              {error}
            </Typography>
          )}

          {/* Organizations Table */}
          <TableContainer component={Paper} variant="outlined">
            <Table>
              <TableHead>
                <TableRow>
                  <TableCell sortDirection={sortBy === 'title' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'title'} direction={sortBy === 'title' ? sortOrder : 'asc'} onClick={() => handleSort('title')}>
                      Organization
                    </TableSortLabel>
                  </TableCell>
                  <TableCell sortDirection={sortBy === 'plan' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'plan'} direction={sortBy === 'plan' ? sortOrder : 'asc'} onClick={() => handleSort('plan')}>
                      Plan
                    </TableSortLabel>
                  </TableCell>
                  <TableCell sortDirection={sortBy === 'status' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'status'} direction={sortBy === 'status' ? sortOrder : 'asc'} onClick={() => handleSort('status')}>
                      Status
                    </TableSortLabel>
                  </TableCell>
                  <TableCell align="center" sortDirection={sortBy === 'subOrganizations' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'subOrganizations'} direction={sortBy === 'subOrganizations' ? sortOrder : 'asc'} onClick={() => handleSort('subOrganizations')}>
                      Sub-Orgs
                    </TableSortLabel>
                  </TableCell>
                  <TableCell align="center" sortDirection={sortBy === 'members' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'members'} direction={sortBy === 'members' ? sortOrder : 'asc'} onClick={() => handleSort('members')}>
                      Members
                    </TableSortLabel>
                  </TableCell>
                  <TableCell>
                    <Tooltip title="Active people who are not administrators">
                      <span>Roles</span>
                    </Tooltip>
                  </TableCell>
                  <TableCell align="center" sortDirection={sortBy === 'projects' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'projects'} direction={sortBy === 'projects' ? sortOrder : 'asc'} onClick={() => handleSort('projects')}>
                      Projects
                    </TableSortLabel>
                  </TableCell>
                  <TableCell align="center" sortDirection={sortBy === 'courses' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'courses'} direction={sortBy === 'courses' ? sortOrder : 'asc'} onClick={() => handleSort('courses')}>
                      Courses
                    </TableSortLabel>
                  </TableCell>
                  <TableCell sortDirection={sortBy === 'createdAt' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'createdAt'} direction={sortBy === 'createdAt' ? sortOrder : 'asc'} onClick={() => handleSort('createdAt')}>
                      Created
                    </TableSortLabel>
                  </TableCell>
                  <TableCell sortDirection={sortBy === 'lastActiveAt' ? sortOrder : false}>
                    <TableSortLabel active={sortBy === 'lastActiveAt'} direction={sortBy === 'lastActiveAt' ? sortOrder : 'asc'} onClick={() => handleSort('lastActiveAt')}>
                      Last Login
                    </TableSortLabel>
                  </TableCell>
                  <TableCell align="center">Active</TableCell>
                  <TableCell align="center">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={12} align="center" sx={{ py: 4 }}>
                      <CircularProgress size={32} />
                    </TableCell>
                  </TableRow>
                ) : organizations.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={12} align="center" sx={{ py: 4 }}>
                      <Typography sx={{
                        color: "text.secondary"
                      }}>
                        No organizations found
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  organizations.map((org) => {
                    const isActive = org.status === 'active' || !org.status;

                    return (
                      <TableRow
                        key={org.id}
                        sx={{
                          '&:hover': {
                            backgroundColor: alpha(theme.palette.primary.main, 0.04)
                          },
                          opacity: org.status === 'inactive' ? 0.6 : 1
                        }}
                      >
                        <TableCell>
                          <Stack direction="row" spacing={2} sx={{
                            alignItems: "center"
                          }}>
                            {org.logoUrl ? (
                              <Box
                                component="img"
                                src={org.logoUrl}
                                alt={org.title}
                                sx={{
                                  width: 40,
                                  height: 40,
                                  borderRadius: 1,
                                  objectFit: 'cover'
                                }}
                              />
                            ) : (
                              <Box
                                sx={{
                                  width: 40,
                                  height: 40,
                                  borderRadius: 1,
                                  bgcolor: alpha(theme.palette.primary.main, 0.1),
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center'
                                }}
                              >
                                <BankOutlined style={{ fontSize: 20, color: theme.palette.primary.main }} />
                              </Box>
                            )}
                            <Box>
                              <Typography
                                variant="subtitle2"
                                component={NextLink}
                                href={`/internal/organizations/${org.id}`}
                                sx={{
                                  textDecoration: 'none',
                                  color: 'inherit',
                                  '&:hover': { color: 'primary.main', textDecoration: 'underline' }
                                }}
                              >
                                {org.title}
                              </Typography>
                              <Typography variant="caption" sx={{
                                color: "text.secondary"
                              }}>
                                {org.id?.slice(0, 8)}...
                              </Typography>
                            </Box>
                          </Stack>
                        </TableCell>
                        <TableCell>
                          {org.subscription ? (
                            <PlanBadge
                              planId={org.subscription.planId}
                              planName={org.subscription.planName}
                            />
                          ) : (
                            <Typography variant="body2" sx={{
                              color: "text.secondary"
                            }}>
                              No subscription
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={org.status || 'active'} />
                        </TableCell>
                        <TableCell align="center">
                          <Chip
                            size="small"
                            label={org.stats?.subOrganizations || 0}
                            icon={<ApartmentOutlined />}
                            variant="outlined"
                          />
                        </TableCell>
                        <TableCell align="center">
                          <Chip
                            size="small"
                            label={org.stats?.members || 0}
                            icon={<TeamOutlined />}
                            variant="outlined"
                          />
                        </TableCell>
                        <TableCell>
                          <RoleCounts roles={roles && (roles.byOrganization[org.id] ?? [])} />
                        </TableCell>
                        <TableCell align="center">
                          <Chip
                            size="small"
                            label={org.stats?.projects || 0}
                            icon={<ProjectOutlined />}
                            variant="outlined"
                          />
                        </TableCell>
                        <TableCell align="center">
                          <Chip
                            size="small"
                            label={org.stats?.courses || 0}
                            icon={<BookOutlined />}
                            variant="outlined"
                          />
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" sx={{
                            color: "text.secondary"
                          }}>
                            {new Date(org.createdAt).toLocaleDateString()}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" sx={{
                            color: "text.secondary"
                          }}>
                            {org.lastActiveAt
                              ? new Date(org.lastActiveAt).toLocaleDateString()
                              : '—'}
                          </Typography>
                        </TableCell>
                        <TableCell align="center">
                          <Tooltip title={isActive ? 'Active - Click to deactivate' : 'Inactive - Click to reactivate'}>
                            <span>
                              <Switch
                                checked={isActive}
                                onChange={() => handleToggleStatus(org)}
                                color="success"
                                size="small"
                                disabled={actionLoading === org.id}
                              />
                            </span>
                          </Tooltip>
                        </TableCell>
                        <TableCell align="center">
                          <Stack direction="row" spacing={0.5} sx={{
                            justifyContent: "center"
                          }}>
                            <Tooltip title="View Details">
                              <IconButton
                                size="small"
                                color="primary"
                                component={NextLink}
                                href={`/internal/organizations/${org.id}`}
                              >
                                <EyeOutlined />
                              </IconButton>
                            </Tooltip>
                            <Tooltip title="Delete Organization">
                              <span>
                                <IconButton
                                  size="small"
                                  color="error"
                                  onClick={() => handleDeleteClick(org)}
                                  disabled={actionLoading === org.id}
                                >
                                  <DeleteOutlined />
                                </IconButton>
                              </span>
                            </Tooltip>
                          </Stack>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
                {!loading && !error && (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <Typography variant="subtitle2">Roles in all organizations</Typography>
                    </TableCell>
                    <TableCell colSpan={7}>
                      <RoleCounts roles={roles && roles.total} />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography
            variant="caption"
            sx={{
              color: "text.secondary",
              display: "block",
              mt: 1
            }}>
            People who were invited and haven&apos;t signed in yet are not counted
          </Typography>

          {!loading && !error && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>Billing in all organizations</Typography>
              <BillingCounts billing={billing} />
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  display: "block",
                  mt: 1
                }}>
                Deactivated organizations are not counted
              </Typography>
            </Box>
          )}

          {/* Pagination */}
          <TablePagination
            component="div"
            count={totalCount}
            page={page}
            onPageChange={handleChangePage}
            rowsPerPage={rowsPerPage}
            onRowsPerPageChange={handleChangeRowsPerPage}
            rowsPerPageOptions={[10, 25, 50, 100]}
          />
        </MainCard>

        {/* ── Deactivation/Reactivation Confirmation Dialog ── */}
        <Dialog
          open={statusDialog.open}
          onClose={() => setStatusDialog({ open: false, org: null, action: null })}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <ExclamationCircleOutlined style={{ color: theme.palette.warning.main }} />
            {statusDialog.action === 'deactivate' ? 'Deactivate Organization' : 'Reactivate Organization'}
          </DialogTitle>
          <DialogContent>
            {statusDialog.action === 'deactivate' ? (
              <>
                <DialogContentText>
                  Are you sure you want to deactivate <strong>{statusDialog.org?.title}</strong>?
                </DialogContentText>
                <Alert severity="warning" sx={{ mt: 2 }}>
                  This will:
                  <ul style={{ margin: '8px 0', paddingLeft: 20 }}>
                    {peopleItems(peopleCounts?.whenOff, whenOffLines)}
                    <li>Cancel the Stripe subscription immediately</li>
                  </ul>
                </Alert>
                <Alert severity="info" sx={{ mt: 1 }}>
                  Organization data will be preserved. This action can be reversed.
                </Alert>
              </>
            ) : (
              <>
                <DialogContentText>
                  Are you sure you want to reactivate <strong>{statusDialog.org?.title}</strong>?
                </DialogContentText>
                <Alert severity="info" sx={{ mt: 2 }}>
                  Note: Users will NOT be automatically reactivated. You must reactivate them individually.
                  The subscription must also be re-established separately.
                </Alert>
                {statusDialog.org?.isDeletionStarted && (
                  <Alert severity="warning" sx={{ mt: 2 }}>
                    A deletion of this organization was started. The people it already deleted don&apos;t come back. Who kept
                    their account comes back at their next visit, without the role and permissions they had here.
                  </Alert>
                )}
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setStatusDialog({ open: false, org: null, action: null })}>
              Cancel
            </Button>
            <Button
              variant="contained"
              color={statusDialog.action === 'deactivate' ? 'error' : 'success'}
              onClick={handleConfirmStatusChange}
              disabled={statusDialog.action === 'deactivate' && !peopleCounts}
            >
              {statusDialog.action === 'deactivate' ? 'Deactivate' : 'Reactivate'}
            </Button>
          </DialogActions>
        </Dialog>

        {/* ── Hard Delete Confirmation Dialog ── */}
        <Dialog
          open={deleteDialog.open}
          onClose={() => { setDeleteDialog({ open: false, org: null }); setDeleteConfirmText(''); }}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, color: theme.palette.error.main }}>
            <DeleteOutlined />
            Permanently Delete Organization
          </DialogTitle>
          <DialogContent>
            <DialogContentText>
              This will <strong>permanently delete</strong> <strong>{deleteDialog.org?.title}</strong> and ALL its data.
            </DialogContentText>
            <Alert severity="error" sx={{ mt: 2 }}>
              This action is <strong>irreversible</strong>. The following will be permanently removed:
              <ul style={{ margin: '8px 0', paddingLeft: 20 }}>
                {peopleItems(peopleCounts?.whenDeleted, whenDeletedLines)}
                <li>{deleteDialog.org?.stats?.subOrganizations || 0} sub-organization(s)</li>
                <li>{deleteDialog.org?.stats?.projects || 0} project(s) and all related records</li>
                <li>{deleteDialog.org?.stats?.courses || 0} course(s)</li>
                <li>Stripe subscription will be canceled</li>
                <li>WorkOS organization will be deleted</li>
              </ul>
            </Alert>
            <Typography variant="body2" sx={{ mt: 2, mb: 1 }}>
              Type <strong>{deleteDialog.org?.title}</strong> to confirm:
            </Typography>
            <TextField
              fullWidth
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder={deleteDialog.org?.title}
              size="small"
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => { setDeleteDialog({ open: false, org: null }); setDeleteConfirmText(''); }}>
              Cancel
            </Button>
            <Button
              variant="contained"
              color="error"
              onClick={handleConfirmDelete}
              disabled={deleteConfirmText !== deleteDialog.org?.title || !peopleCounts}
            >
              Delete Permanently
            </Button>
          </DialogActions>
        </Dialog>

        {/* ── Snackbar ── */}
        <Snackbar
          open={snackbar.open}
          // What still has to be looked at stays until it is closed
          autoHideDuration={snackbar.severity === 'success' ? 6000 : null}
          onClose={() => setSnackbar({ ...snackbar, open: false })}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        >
          <Alert severity={snackbar.severity} onClose={() => setSnackbar({ ...snackbar, open: false })} variant="filled">
            {snackbar.message}
          </Alert>
        </Snackbar>
      </Container>
    </Page>
  );
};

InternalOrganizationsPage.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default InternalOrganizationsPage;
