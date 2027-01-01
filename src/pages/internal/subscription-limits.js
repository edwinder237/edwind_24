import { useState, useEffect, useRef } from 'react';

// material-ui
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Divider,
  Grid,
  LinearProgress,
  Paper,
  Skeleton,
  Snackbar,
  Alert,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
  alpha,
  useTheme
} from '@mui/material';

// icons
import {
  CrownOutlined,
  StarOutlined,
  RocketOutlined,
  SaveOutlined,
  UndoOutlined,
  InfoCircleOutlined,
  CheckCircleOutlined,
  WarningOutlined
} from '@ant-design/icons';

// project imports
import Layout from 'layout';
import Page from 'components/Page';
import MainCard from 'components/MainCard';
import useUser from 'hooks/useUser';
import { FEATURES, TOGGLEABLE_FEATURE_KEYS, FEATURE_CONFIG_MARKER } from 'lib/features/featureAccess';
import { useGetPlanLimitsQuery, useSavePlanLimitsMutation, EACH_TIME } from 'store/api/ownerConsoleApi';
import { refusalOf, useWaitingSinceOpen } from 'store/api/organizationApi';
const FEATURE_LABELS = Object.fromEntries(
  TOGGLEABLE_FEATURE_KEYS.map(key => [key, { label: FEATURES[key].name, description: FEATURES[key].description }])
);

// Ordered list of limit keys for display
const LIMIT_KEYS = [
  'maxProjects',
  'maxProjectsPerMonth',
  'maxParticipants',
  'maxInstructors',
  'maxSubOrganizations',
  'maxCourses',
  'maxCurriculums',
  'maxCustomRoles',
  'maxTrainingRecipients',
  'maxEmailsPerMonth',
  'maxSmartPulsePerDay'
];

const LIMIT_LABELS = {
  maxProjects: { label: 'Max Projects', description: 'Total active projects allowed' },
  maxProjectsPerMonth: { label: 'Max Projects / Month', description: 'Projects that can be created per month' },
  maxParticipants: { label: 'Max Users (Participants)', description: 'Total unique participants across all projects' },
  maxInstructors: { label: 'Max Instructors', description: 'Total instructors in the organization' },
  maxSubOrganizations: { label: 'Max Sub-Organizations', description: 'Number of sub-organizations allowed' },
  maxCourses: { label: 'Max Courses', description: 'Total courses that can be created' },
  maxCurriculums: { label: 'Max Curriculums', description: 'Total curriculums that can be created' },
  maxCustomRoles: { label: 'Max Custom Roles', description: 'Custom participant roles per organization' },
  maxTrainingRecipients: { label: 'Max Training Recipients', description: 'Total training recipients (clients) allowed' },
  maxEmailsPerMonth: { label: 'Max Emails / Month', description: 'Outbound emails sent per month' },
  maxSmartPulsePerDay: { label: 'SmartPulse / Day', description: 'SmartPulse AI calls per day' }
};

const PLAN_META = {
  essential: { icon: <RocketOutlined />, color: 'default', label: 'Essential' },
  professional: { icon: <StarOutlined />, color: 'primary', label: 'Professional' },
  enterprise: { icon: <CrownOutlined />, color: 'warning', label: 'Enterprise' }
};

// Map usage keys to their corresponding limit keys
const USAGE_COLUMNS = [
  { usageKey: 'projects', limitKey: 'maxProjects', label: 'Projects' },
  { usageKey: 'participants', limitKey: 'maxParticipants', label: 'Users' },
  { usageKey: 'subOrganizations', limitKey: 'maxSubOrganizations', label: 'Sub-Orgs' },
  { usageKey: 'instructors', limitKey: 'maxInstructors', label: 'Instructors' },
  { usageKey: 'courses', limitKey: 'maxCourses', label: 'Courses' },
  { usageKey: 'curriculums', limitKey: 'maxCurriculums', label: 'Curriculums' },
  { usageKey: 'customRoles', limitKey: 'maxCustomRoles', label: 'Roles' }
];

// ==============================|| USAGE CELL ||============================== //

const UsageCell = ({ used, limit }) => {
  const theme = useTheme();
  const isUnlimited = limit === -1 || limit === undefined;
  const pct = isUnlimited ? 0 : limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
  const isOver = !isUnlimited && limit > 0 && used >= limit;
  const isWarning = !isUnlimited && limit > 0 && pct >= 80 && !isOver;

  const color = isOver
    ? theme.palette.error.main
    : isWarning
    ? theme.palette.warning.main
    : theme.palette.success.main;

  return (
    <Box sx={{ minWidth: 70 }}>
      <Typography variant="body2" sx={{ fontWeight: 500, color: isOver ? 'error.main' : 'text.primary' }}>
        {used}{' '}
        <Typography component="span" variant="caption" sx={{
          color: "text.secondary"
        }}>
          / {isUnlimited ? '\u221E' : limit}
        </Typography>
      </Typography>
      {!isUnlimited && (
        <LinearProgress
          variant="determinate"
          value={pct}
          sx={{
            mt: 0.5,
            height: 4,
            borderRadius: 2,
            bgcolor: alpha(color, 0.15),
            '& .MuiLinearProgress-bar': { bgcolor: color, borderRadius: 2 }
          }}
        />
      )}
    </Box>
  );
};

// ==============================|| PLAN LIMIT CARD ||============================== //

const PlanLimitCard = ({ plan, editedLimits, editedFeatures, onLimitChange, onToggleUnlimited, onToggleFeature, onSave, onReset, saving, hasChanges }) => {
  const theme = useTheme();
  const meta = PLAN_META[plan.planId] || PLAN_META.essential;

  return (
    <Card variant="outlined" sx={{ height: '100%' }}>
      <CardContent>
        {/* Plan header */}
        <Stack
          direction="row"
          spacing={1.5}
          sx={{
            alignItems: "center",
            mb: 3
          }}>
          <Box
            sx={{
              p: 1,
              borderRadius: 1,
              bgcolor: alpha(
                meta.color === 'default'
                  ? theme.palette.grey[500]
                  : meta.color === 'primary'
                  ? theme.palette.primary.main
                  : theme.palette.warning.main,
                0.1
              )
            }}
          >
            {meta.icon}
          </Box>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h5">{plan.name}</Typography>
            <Typography variant="caption" sx={{
              color: "text.secondary"
            }}>
              {plan.description}
            </Typography>
          </Box>
          <Chip label={meta.label} color={meta.color} size="small" variant="outlined" />
        </Stack>

        {/* Limit rows */}
        <Stack spacing={1.5}>
          {LIMIT_KEYS.map((key) => {
            const value = editedLimits[key];
            const isUnlimited = value === -1;
            const info = LIMIT_LABELS[key];

            return (
              <Stack key={key} direction="row" spacing={1} sx={{
                alignItems: "center"
              }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.5} sx={{
                    alignItems: "center"
                  }}>
                    <Typography variant="body2" noWrap>
                      {info.label}
                    </Typography>
                    <Tooltip title={info.description} arrow placement="top">
                      <InfoCircleOutlined style={{ fontSize: 12, color: theme.palette.text.disabled, cursor: 'help' }} />
                    </Tooltip>
                  </Stack>
                </Box>
                <TextField
                  type="number"
                  size="small"
                  value={isUnlimited ? '' : (value ?? 0)}
                  disabled={isUnlimited}
                  onChange={(e) => {
                    const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                    if (!isNaN(val) && val >= 0) {
                      onLimitChange(plan.planId, key, val);
                    }
                  }}
                  sx={{ width: 100 }}
                  placeholder={isUnlimited ? 'Unlimited' : '0'}
                  slotProps={{
                    htmlInput: { min: 0, style: { textAlign: 'right' } }
                  }}
                />
                <Tooltip title={isUnlimited ? 'Set to limited' : 'Set to unlimited'} arrow>
                  <Stack direction="row" spacing={0.5} sx={{
                    alignItems: "center"
                  }}>
                    <Typography
                      variant="caption"
                      sx={{
                        color: "text.secondary",
                        fontSize: '0.65rem'
                      }}>
                      {isUnlimited ? 'Unl.' : 'Ltd.'}
                    </Typography>
                    <Switch
                      size="small"
                      checked={isUnlimited}
                      onChange={() => onToggleUnlimited(plan.planId, key)}
                    />
                  </Stack>
                </Tooltip>
              </Stack>
            );
          })}
        </Stack>

        {/* Feature toggles */}
        <Divider sx={{ mt: 3, mb: 1 }} />
        <Typography variant="subtitle2" sx={{ mb: 1 }}>
          Features
        </Typography>
        <Stack spacing={0.5}>
          {TOGGLEABLE_FEATURE_KEYS.map((key) => {
            const isEnabled = editedFeatures?.includes(key);
            const info = FEATURE_LABELS[key];

            return (
              <Stack key={key} direction="row" spacing={1} sx={{
                alignItems: "center"
              }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={0.5} sx={{
                    alignItems: "center"
                  }}>
                    <Typography variant="body2" noWrap sx={{ fontSize: '0.8rem' }}>
                      {info.label}
                    </Typography>
                    <Tooltip title={info.description} arrow placement="top">
                      <InfoCircleOutlined style={{ fontSize: 11, color: theme.palette.text.disabled, cursor: 'help' }} />
                    </Tooltip>
                  </Stack>
                </Box>
                <Switch
                  size="small"
                  checked={isEnabled}
                  onChange={() => onToggleFeature(plan.planId, key)}
                />
              </Stack>
            );
          })}
        </Stack>

        {/* Actions */}
        <Stack direction="row" spacing={1} sx={{ mt: 3 }}>
          <Button
            variant="contained"
            size="small"
            startIcon={saving ? <CircularProgress size={14} color="inherit" /> : <SaveOutlined />}
            onClick={() => onSave(plan.planId)}
            disabled={saving || !hasChanges}
            fullWidth
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </Button>
          <Button
            variant="outlined"
            size="small"
            startIcon={<UndoOutlined />}
            onClick={() => onReset(plan.planId)}
            disabled={saving}
          >
            Reset
          </Button>
        </Stack>

        {plan.updatedAt && (
          <Typography
            variant="caption"
            sx={{
              color: "text.disabled",
              display: 'block',
              mt: 1.5,
              textAlign: 'center'
            }}>
            Last updated: {new Date(plan.updatedAt).toLocaleDateString()}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
};

// ==============================|| SUBSCRIPTION LIMITS PAGE ||============================== //

const InternalSubscriptionLimitsPage = () => {
  const theme = useTheme();
  const { user, loading: userLoading } = useUser();

  const [editedLimits, setEditedLimits] = useState({});
  const [originalLimits, setOriginalLimits] = useState({});
  const [codeDefaults, setCodeDefaults] = useState({});
  const [editedFeatures, setEditedFeatures] = useState({});
  const [originalFeatures, setOriginalFeatures] = useState({});
  const [codeDefaultFeatures, setCodeDefaultFeatures] = useState({});
  const [saving, setSaving] = useState({});
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'success' });

  const isOwner = user?.isPlatformAdmin === true;

  // The plans and the organisations on each, asked each time the page opens. What is typed starts from the
  // first answer of this visit and is kept until it is saved, as before.
  const limitsAnswer = useGetPlanLimitsQuery(undefined, { ...EACH_TIME, skip: !isOwner });
  const [savePlanLimits] = useSavePlanLimitsMutation();
  const loading = useWaitingSinceOpen(limitsAnswer);
  const plans = limitsAnswer.data?.plans ?? [];
  const organizations = limitsAnswer.data?.organizations ?? [];
  const started = useRef(false);

  const startFrom = (data) => {
    const initial = {};
    const originals = {};
    const defaults = {};
    const initFeatures = {};
    const origFeatures = {};
    const defaultFeatures = {};
    data.plans.forEach((plan) => {
      const limits = {};
      LIMIT_KEYS.forEach((key) => {
        limits[key] = plan.resourceLimits?.[key] ?? plan.codeDefaults?.[key] ?? 0;
      });
      initial[plan.planId] = limits;
      originals[plan.planId] = { ...limits };
      defaults[plan.planId] = plan.codeDefaults || {};

      // Features: DB is authoritative when the config marker is present (admin saved before).
      // Otherwise merge code defaults for toggleable keys so they show correct initial state.
      const dbFeatures = Array.isArray(plan.features) && plan.features.length > 0 ? plan.features : null;
      const codeFeats = plan.codeDefaultFeatures || [];

      let features;
      if (dbFeatures) {
        const featuresConfigured = dbFeatures.includes(FEATURE_CONFIG_MARKER);
        if (featuresConfigured) {
          // Admin previously saved — DB is authoritative. Strip marker for UI display.
          features = dbFeatures.filter(f => f !== FEATURE_CONFIG_MARKER);
        } else {
          // Never saved from admin UI — merge code defaults for toggleable keys
          features = [...dbFeatures];
          TOGGLEABLE_FEATURE_KEYS.forEach(key => {
            if (codeFeats.includes(key) && !features.includes(key)) {
              features.push(key);
            }
          });
        }
      } else {
        features = [...codeFeats];
      }

      initFeatures[plan.planId] = [...features];
      origFeatures[plan.planId] = [...features];
      defaultFeatures[plan.planId] = codeFeats;
    });
    setEditedLimits(initial);
    setOriginalLimits(originals);
    setCodeDefaults(defaults);
    setEditedFeatures(initFeatures);
    setOriginalFeatures(origFeatures);
    setCodeDefaultFeatures(defaultFeatures);
  };

  useEffect(() => {
    if (loading || !limitsAnswer.data || started.current) return;
    started.current = true;
    startFrom(limitsAnswer.data);
  }, [loading, limitsAnswer.data]);

  useEffect(() => {
    if (limitsAnswer.error) setSnackbar({ open: true, message: refusalOf(limitsAnswer.error, 'Failed to fetch subscription plans'), severity: 'error' });
  }, [limitsAnswer.error]);

  const handleLimitChange = (planId, key, value) => {
    setEditedLimits((prev) => ({
      ...prev,
      [planId]: {
        ...prev[planId],
        [key]: value
      }
    }));
  };

  const handleToggleUnlimited = (planId, key) => {
    setEditedLimits((prev) => {
      const current = prev[planId][key];
      return {
        ...prev,
        [planId]: {
          ...prev[planId],
          [key]: current === -1 ? (codeDefaults[planId]?.[key] ?? 0) : -1
        }
      };
    });
  };

  const handleToggleFeature = (planId, featureKey) => {
    setEditedFeatures((prev) => {
      const current = prev[planId] || [];
      const updated = current.includes(featureKey)
        ? current.filter(f => f !== featureKey)
        : [...current, featureKey];
      return { ...prev, [planId]: updated };
    });
  };

  const handleSave = async (planId) => {
    setSaving((prev) => ({ ...prev, [planId]: true }));
    try {
      // Include marker so access checks know admin explicitly configured toggleable features
      const featuresToSave = [...(editedFeatures[planId] || [])];
      if (!featuresToSave.includes(FEATURE_CONFIG_MARKER)) {
        featuresToSave.push(FEATURE_CONFIG_MARKER);
      }
      await savePlanLimits({ planId, resourceLimits: editedLimits[planId], features: featuresToSave }).unwrap();
      setSnackbar({ open: true, message: `${PLAN_META[planId]?.label || planId} plan updated successfully`, severity: 'success' });
      // Update originals to reflect saved state
      setOriginalLimits((prev) => ({
        ...prev,
        [planId]: { ...editedLimits[planId] }
      }));
      setOriginalFeatures((prev) => ({
        ...prev,
        [planId]: [...(editedFeatures[planId] || [])]
      }));
    } catch (err) {
      setSnackbar({ open: true, message: refusalOf(err, 'Failed to save'), severity: 'error' });
    } finally {
      setSaving((prev) => ({ ...prev, [planId]: false }));
    }
  };

  const handleReset = (planId) => {
    const defaults = codeDefaults[planId] || {};
    const resetLimits = {};
    LIMIT_KEYS.forEach((key) => {
      resetLimits[key] = defaults[key] ?? 0;
    });
    setEditedLimits((prev) => ({
      ...prev,
      [planId]: resetLimits
    }));
    setEditedFeatures((prev) => ({
      ...prev,
      [planId]: [...(codeDefaultFeatures[planId] || [])]
    }));
  };

  const hasChanges = (planId) => {
    const currentLimits = editedLimits[planId];
    const originalLimitsForPlan = originalLimits[planId];
    const limitsChanged = currentLimits && originalLimitsForPlan &&
      LIMIT_KEYS.some((key) => currentLimits[key] !== originalLimitsForPlan[key]);

    const currentFeats = editedFeatures[planId] || [];
    const originalFeats = originalFeatures[planId] || [];
    const featuresChanged = currentFeats.length !== originalFeats.length ||
      currentFeats.some(f => !originalFeats.includes(f));

    return limitsChanged || featuresChanged;
  };

  // Loading state
  if (userLoading) {
    return (
      <Page title="Subscription Limits">
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
          <CircularProgress />
        </Box>
      </Page>
    );
  }

  // Not owner
  if (!isOwner) {
    return (
      <Page title="Subscription Limits">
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
    <Page title="Subscription Limits">
      <Container maxWidth="xl" sx={{ py: 3 }}>
        {/* Header */}
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mb: 3
          }}>
          <Box>
            <Typography variant="h4">Subscription Limits</Typography>
            <Typography variant="body2" sx={{
              color: "text.secondary"
            }}>
              Set resource limits for each subscription plan. Use -1 or the toggle for unlimited.
            </Typography>
          </Box>
          <Chip icon={<CrownOutlined />} label="Owner Only" color="warning" variant="outlined" />
        </Stack>

        {loading ? (
          <Grid container spacing={3}>
            {[1, 2, 3].map((i) => (
              <Grid
                key={i}
                size={{
                  xs: 12,
                  md: 4
                }}>
                <Card variant="outlined">
                  <CardContent>
                    <Skeleton variant="text" width="60%" height={32} sx={{ mb: 2 }} />
                    {LIMIT_KEYS.map((key) => (
                      <Skeleton key={key} variant="rectangular" height={36} sx={{ mb: 1, borderRadius: 1 }} />
                    ))}
                    <Skeleton variant="rectangular" height={36} sx={{ mt: 2, borderRadius: 1 }} />
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>
        ) : (
          <Grid container spacing={3}>
            {plans.map((plan) => (
              <Grid
                key={plan.planId}
                size={{
                  xs: 12,
                  md: 4
                }}>
                <PlanLimitCard
                  plan={plan}
                  editedLimits={editedLimits[plan.planId] || {}}
                  editedFeatures={editedFeatures[plan.planId] || []}
                  onLimitChange={handleLimitChange}
                  onToggleUnlimited={handleToggleUnlimited}
                  onToggleFeature={handleToggleFeature}
                  onSave={handleSave}
                  onReset={handleReset}
                  saving={saving[plan.planId] || false}
                  hasChanges={hasChanges(plan.planId)}
                />
              </Grid>
            ))}
          </Grid>
        )}

        {/* Organization Usage Table */}
        {!loading && (
          <MainCard
            title="Organization Usage"
            secondary={
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Current resource usage vs plan limits for each organization
              </Typography>
            }
            sx={{ mt: 3 }}
          >
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Organization</TableCell>
                    <TableCell>Plan</TableCell>
                    {USAGE_COLUMNS.map((col) => (
                      <TableCell key={col.usageKey} align="center">
                        {col.label}
                      </TableCell>
                    ))}
                    <TableCell align="center">Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {organizations.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={USAGE_COLUMNS.length + 3} align="center" sx={{ py: 4 }}>
                        <Typography sx={{
                          color: "text.secondary"
                        }}>No organizations found</Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    organizations.map((org) => {
                      const hasAnyOverage = USAGE_COLUMNS.some((col) => {
                        const limit = org.limits?.[col.limitKey];
                        return limit !== -1 && limit !== undefined && limit > 0 && org.usage[col.usageKey] >= limit;
                      });

                      return (
                        <TableRow
                          key={org.id}
                          sx={{
                            '&:hover': { backgroundColor: alpha(theme.palette.primary.main, 0.04) },
                            ...(hasAnyOverage && { backgroundColor: alpha(theme.palette.error.main, 0.03) })
                          }}
                        >
                          <TableCell>
                            <Typography variant="subtitle2">{org.name}</Typography>
                          </TableCell>
                          <TableCell>
                            {org.planId ? (
                              <Chip
                                size="small"
                                label={PLAN_META[org.planId]?.label || org.planName}
                                color={PLAN_META[org.planId]?.color || 'default'}
                                icon={PLAN_META[org.planId]?.icon}
                                variant="filled"
                              />
                            ) : (
                              <Typography variant="caption" sx={{
                                color: "text.secondary"
                              }}>
                                No plan
                              </Typography>
                            )}
                          </TableCell>
                          {USAGE_COLUMNS.map((col) => (
                            <TableCell key={col.usageKey} align="center">
                              <UsageCell
                                used={org.usage[col.usageKey] || 0}
                                limit={org.limits?.[col.limitKey]}
                              />
                            </TableCell>
                          ))}
                          <TableCell align="center">
                            {hasAnyOverage ? (
                              <Tooltip title="At or over limit on one or more resources">
                                <WarningOutlined style={{ color: theme.palette.error.main, fontSize: 18 }} />
                              </Tooltip>
                            ) : (
                              <Tooltip title="Within limits">
                                <CheckCircleOutlined style={{ color: theme.palette.success.main, fontSize: 18 }} />
                              </Tooltip>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </MainCard>
        )}

        {/* Snackbar */}
        <Snackbar
          open={snackbar.open}
          autoHideDuration={4000}
          onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        >
          <Alert
            onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
            severity={snackbar.severity}
            variant="filled"
            sx={{ width: '100%' }}
          >
            {snackbar.message}
          </Alert>
        </Snackbar>
      </Container>
    </Page>
  );
};

InternalSubscriptionLimitsPage.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default InternalSubscriptionLimitsPage;
