import { useState, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';

// material-ui
import {
  Box,
  Card,
  CardContent,
  Chip,
  Container,
  FormControl,
  Grid,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
  alpha,
  useTheme
} from '@mui/material';

// date pickers
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import dayjs from 'dayjs';

// icons
import {
  ApiOutlined,
  CloudUploadOutlined,
  MailOutlined,
  RobotOutlined,
  EnvironmentOutlined,
  DollarOutlined,
  BankOutlined,
  ThunderboltOutlined,
  CrownOutlined,
  ArrowUpOutlined,
  ArrowDownOutlined,
  FireOutlined,
  DatabaseOutlined,
  ClockCircleOutlined,
  CloudServerOutlined,
  SwapOutlined,
  InfoCircleOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  SendOutlined
} from '@ant-design/icons';

// project imports
import Layout from 'layout';
import Page from 'components/Page';
import MainCard from 'components/MainCard';
import useUser from 'hooks/useUser';
import { useGetOwnerOrganizationsQuery, useGetUsageStatsQuery, useServiceUsage, EACH_TIME } from 'store/api/ownerConsoleApi';
import { refusalOf } from 'store/api/organizationApi';

// Dynamic import for ApexCharts (no SSR)
const ReactApexChart = dynamic(() => import('react-apexcharts'), { ssr: false });

// ==============================|| PROVIDER ICONS ||============================== //

const providerIcons = {
  gemini: <RobotOutlined style={{ fontSize: 20 }} />,
  resend: <MailOutlined style={{ fontSize: 20 }} />,
  r2: <CloudUploadOutlined style={{ fontSize: 20 }} />,
  maps: <EnvironmentOutlined style={{ fontSize: 20 }} />
};

const providerColors = {
  gemini: '#8B5CF6', // purple
  resend: '#10B981', // green
  r2: '#F59E0B', // amber
  maps: '#3B82F6' // blue
};

const providerLabels = {
  gemini: 'Gemini AI',
  resend: 'Resend Email',
  r2: 'Cloudflare R2',
  maps: 'Google Maps'
};

// ==============================|| METRIC CARD ||============================== //

const MetricCard = ({ title, value, subtitle, icon, color = 'primary', loading = false }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card sx={{ height: '100%' }}>
        <CardContent>
          <Skeleton variant="text" width={100} />
          <Skeleton variant="text" width={80} height={40} />
          <Skeleton variant="text" width={120} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Stack
          direction="row"
          sx={{
            justifyContent: "space-between",
            alignItems: "flex-start"
          }}>
          <Box>
            <Typography
              variant="body2"
              sx={{
                color: "text.secondary",
                mb: 1
              }}>
              {title}
            </Typography>
            <Typography variant="h3" sx={{ mb: 1 }}>
              {value}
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

// ==============================|| PROVIDER BREAKDOWN ||============================== //

const ProviderBreakdown = ({ data, loading }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card sx={{ height: '100%' }}>
        <CardContent>
          <Skeleton variant="text" width={150} sx={{ mb: 3 }} />
          {[1, 2, 3, 4].map((i) => (
            <Box key={i} sx={{ mb: 2 }}>
              <Skeleton variant="text" width="100%" />
              <Skeleton variant="rectangular" height={8} sx={{ borderRadius: 1 }} />
            </Box>
          ))}
        </CardContent>
      </Card>
    );
  }

  const total = data.reduce((sum, item) => sum + item.count, 0);

  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="h6" sx={{ mb: 3 }}>
          Usage by Provider
        </Typography>
        <Stack spacing={2}>
          {data.map((item) => {
            const percentage = total > 0 ? (item.count / total) * 100 : 0;
            const color = providerColors[item.provider] || theme.palette.primary.main;

            return (
              <Box key={item.provider}>
                <Stack
                  direction="row"
                  sx={{
                    justifyContent: "space-between",
                    alignItems: "center",
                    mb: 0.5
                  }}>
                  <Stack direction="row" spacing={1} sx={{
                    alignItems: "center"
                  }}>
                    <Box sx={{ color }}>{providerIcons[item.provider]}</Box>
                    <Typography variant="body2">{providerLabels[item.provider] || item.provider}</Typography>
                  </Stack>
                  <Typography variant="body2" sx={{
                    fontWeight: 600
                  }}>
                    {item.count.toLocaleString()} ({percentage.toFixed(1)}%)
                  </Typography>
                </Stack>
                <LinearProgress
                  variant="determinate"
                  value={percentage}
                  sx={{
                    height: 8,
                    borderRadius: 4,
                    bgcolor: alpha(color, 0.1),
                    '& .MuiLinearProgress-bar': {
                      bgcolor: color,
                      borderRadius: 4
                    }
                  }}
                />
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  Est. cost: ${(item.cost || 0).toFixed(4)}
                </Typography>
              </Box>
            );
          })}
        </Stack>
      </CardContent>
    </Card>
  );
};

// ==============================|| COST BY ORGANIZATION CHART ||============================== //

const CostByOrgChart = ({ data, totalCost = 0, neonCost = 0, globalTotals = null, loading }) => {
  const theme = useTheme();

  const chartData = useMemo(() => {
    if (!data || data.length === 0) return { series: [], labels: [] };

    // Calculate global total calls for proportional DB cost
    const globalTotalCalls = globalTotals?.totalCalls || data.reduce((sum, org) => sum + (org.count || 0), 0);

    // Calculate total cost (API + proportional DB) for each org
    const orgsWithTotalCost = data.map(org => {
      const dbCost = globalTotalCalls > 0 ? ((org.count || 0) / globalTotalCalls) * neonCost : 0;
      return {
        ...org,
        totalCost: (org.cost || 0) + dbCost
      };
    });

    // Filter organizations with totalCost > 0 and sort by totalCost descending
    const orgsWithCost = orgsWithTotalCost
      .filter((org) => org.totalCost > 0)
      .sort((a, b) => b.totalCost - a.totalCost)
      .slice(0, 8);

    return {
      series: orgsWithCost.map((org) => parseFloat((org.totalCost || 0).toFixed(4))),
      labels: orgsWithCost.map((org) => org.organizationName || 'Unknown')
    };
  }, [data, neonCost, globalTotals]);

  const options = {
    chart: {
      type: 'donut',
      height: 320
    },
    colors: ['#8B5CF6', '#10B981', '#F59E0B', '#3B82F6', '#EC4899', '#06B6D4', '#EF4444', '#84CC16'],
    labels: chartData.labels,
    dataLabels: {
      enabled: true,
      formatter: (val) => `${val.toFixed(1)}%`
    },
    plotOptions: {
      pie: {
        donut: {
          size: '65%',
          labels: {
            show: true,
            name: {
              show: true,
              fontSize: '14px',
              color: theme.palette.text.primary
            },
            value: {
              show: true,
              fontSize: '16px',
              fontWeight: 600,
              color: theme.palette.text.primary,
              formatter: (val) => `$${parseFloat(val).toFixed(4)}`
            },
            total: {
              show: true,
              showAlways: true,
              label: 'Total Cost',
              fontSize: '12px',
              color: theme.palette.text.secondary,
              formatter: () => `$${totalCost.toFixed(4)}`
            }
          }
        }
      }
    },
    legend: {
      position: 'bottom',
      fontSize: '12px',
      labels: {
        colors: theme.palette.text.secondary
      },
      itemMargin: {
        horizontal: 8,
        vertical: 4
      }
    },
    tooltip: {
      theme: theme.palette.mode,
      y: {
        formatter: (val) => `$${val.toFixed(4)}`
      }
    },
    stroke: {
      show: false
    }
  };

  if (loading) {
    return (
      <Card sx={{ height: '100%' }}>
        <CardContent>
          <Skeleton variant="text" width={150} sx={{ mb: 2 }} />
          <Skeleton variant="circular" width={250} height={250} sx={{ mx: 'auto' }} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="h6" sx={{ mb: 2 }}>
          Cost by Organization
        </Typography>
        {chartData.series.length > 0 ? (
          <ReactApexChart options={options} series={chartData.series} type="donut" height={320} />
        ) : (
          <Box sx={{ height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Typography sx={{
              color: "text.secondary"
            }}>No organization cost data</Typography>
          </Box>
        )}
      </CardContent>
    </Card>
  );
};

// ==============================|| USERS TABLE ||============================== //

const UsersTable = ({ data, loading }) => {
  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Skeleton variant="rectangular" height={200} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" sx={{ mb: 2 }}>
          Usage by User
        </Typography>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>#</TableCell>
                <TableCell>User</TableCell>
                <TableCell>Organization</TableCell>
                <TableCell align="right">API Calls</TableCell>
                <TableCell align="right">Est. Cost</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} align="center">
                    <Typography
                      sx={{
                        color: "text.secondary",
                        py: 3
                      }}>
                      No user data available
                    </Typography>
                  </TableCell>
                </TableRow>
              ) : (
                data.map((user, index) => (
                  <TableRow key={user.userId || index} hover>
                    <TableCell>
                      <Typography variant="body2" sx={{
                        fontWeight: 600
                      }}>
                        {index + 1}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Box>
                        <Typography variant="body2" sx={{
                          fontWeight: 500
                        }}>
                          {user.userName || 'Unknown'}
                        </Typography>
                        {user.userEmail && (
                          <Typography variant="caption" sx={{
                            color: "text.secondary"
                          }}>
                            {user.userEmail}
                          </Typography>
                        )}
                      </Box>
                    </TableCell>
                    <TableCell>
                      <Box>
                        <Typography variant="body2" sx={{
                          fontWeight: 500
                        }}>
                          {user.organizationName || '-'}
                        </Typography>
                        {user.subOrganizationName && (
                          <Typography variant="caption" sx={{
                            color: "text.secondary"
                          }}>
                            {user.subOrganizationName}
                          </Typography>
                        )}
                      </Box>
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2">{user.count?.toLocaleString()}</Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" sx={{
                        fontWeight: 600
                      }}>
                        ${(user.cost || 0).toFixed(4)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </CardContent>
    </Card>
  );
};

// ==============================|| ORGANIZATIONS TABLE ||============================== //

const OrganizationsTable = ({ data, neonCost = 0, resendCost = 0, mapsCost = 0, globalTotals = null, loading }) => {
  const theme = useTheme();
  const totalApiCost = data.reduce((sum, org) => sum + (org.cost || 0), 0);
  const displayedTotalCalls = data.reduce((sum, org) => sum + (org.count || 0), 0);

  // Use global totals when available for accurate proportional calculation
  const globalTotalCalls = globalTotals?.totalCalls || displayedTotalCalls;

  // Calculate DB cost per org proportionally based on their share of GLOBAL API calls
  const getOrgDbCost = (orgCalls) => {
    if (globalTotalCalls === 0 || neonCost === 0) return 0;
    return (orgCalls / globalTotalCalls) * neonCost;
  };

  // Calculate Email cost per org proportionally based on their share of GLOBAL API calls
  const getOrgEmailCost = (orgCalls) => {
    if (globalTotalCalls === 0 || resendCost === 0) return 0;
    return (orgCalls / globalTotalCalls) * resendCost;
  };

  // Calculate Maps cost per org proportionally based on their share of GLOBAL API calls
  const getOrgMapsCost = (orgCalls) => {
    if (globalTotalCalls === 0 || mapsCost === 0) return 0;
    return (orgCalls / globalTotalCalls) * mapsCost;
  };

  // Calculate total displayed costs (sum of proportional costs for displayed orgs)
  const displayedNeonCost = data.reduce((sum, org) => sum + getOrgDbCost(org.count || 0), 0);
  const displayedEmailCost = data.reduce((sum, org) => sum + getOrgEmailCost(org.count || 0), 0);
  const displayedMapsCost = data.reduce((sum, org) => sum + getOrgMapsCost(org.count || 0), 0);

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Skeleton variant="rectangular" height={300} />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardContent>
        <Typography variant="h6" sx={{ mb: 2 }}>
          Usage by Organization
        </Typography>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>#</TableCell>
                <TableCell>Organization</TableCell>
                <TableCell align="center">Plan</TableCell>
                <TableCell align="right">Users</TableCell>
                <TableCell align="right">API Calls</TableCell>
                <TableCell align="right">API Cost</TableCell>
                <TableCell align="right">DB Cost</TableCell>
                <TableCell align="right">Email Cost</TableCell>
                <TableCell align="right">Maps Cost</TableCell>
                <TableCell align="right">Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} align="center">
                    <Typography
                      sx={{
                        color: "text.secondary",
                        py: 3
                      }}>
                      No usage data available
                    </Typography>
                  </TableCell>
                </TableRow>
              ) : (
                <>
                  {data.map((org, index) => {
                    const orgDbCost = getOrgDbCost(org.count || 0);
                    const orgEmailCost = getOrgEmailCost(org.count || 0);
                    const orgMapsCost = getOrgMapsCost(org.count || 0);
                    const orgTotalCost = (org.cost || 0) + orgDbCost + orgEmailCost + orgMapsCost;
                    return (
                      <TableRow key={org.organizationId || index} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{
                            fontWeight: 600
                          }}>
                            {index + 1}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" sx={{
                            fontWeight: 500
                          }}>
                            {org.organizationName || 'Unknown'}
                          </Typography>
                        </TableCell>
                        <TableCell align="center">
                          {org.subscription?.status === 'active' ? (
                            <Tooltip title={org.subscription?.planName || org.subscription?.planId || 'Active'}>
                              <Chip
                                icon={<CheckCircleOutlined />}
                                label={org.subscription?.planName || 'Active'}
                                size="small"
                                sx={{
                                  bgcolor: alpha('#10B981', 0.15),
                                  color: '#10B981',
                                  fontWeight: 600,
                                  fontSize: '0.7rem',
                                  height: 22,
                                  '& .MuiChip-icon': { color: '#10B981', fontSize: 12 }
                                }}
                              />
                            </Tooltip>
                          ) : org.subscription?.status === 'trialing' ? (
                            <Tooltip title="Trial Period">
                              <Chip
                                icon={<ClockCircleOutlined />}
                                label="Trial"
                                size="small"
                                sx={{
                                  bgcolor: alpha('#F59E0B', 0.15),
                                  color: '#F59E0B',
                                  fontWeight: 600,
                                  fontSize: '0.7rem',
                                  height: 22,
                                  '& .MuiChip-icon': { color: '#F59E0B', fontSize: 12 }
                                }}
                              />
                            </Tooltip>
                          ) : (
                            <Tooltip title="No active subscription">
                              <Chip
                                icon={<CloseCircleOutlined />}
                                label="Free"
                                size="small"
                                sx={{
                                  bgcolor: alpha('#6B7280', 0.15),
                                  color: '#6B7280',
                                  fontWeight: 600,
                                  fontSize: '0.7rem',
                                  height: 22,
                                  '& .MuiChip-icon': { color: '#6B7280', fontSize: 12 }
                                }}
                              />
                            </Tooltip>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2" sx={{ color: '#6366F1' }}>
                            {org.userCount || 0}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2">{org.count?.toLocaleString()}</Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2">
                            ${(org.cost || 0).toFixed(4)}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2" sx={{ color: '#00E599' }}>
                            ${orgDbCost.toFixed(4)}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2" sx={{ color: '#10B981' }}>
                            ${orgEmailCost.toFixed(4)}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2" sx={{ color: '#4285F4' }}>
                            ${orgMapsCost.toFixed(4)}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Typography variant="body2" sx={{
                            fontWeight: 600
                          }}>
                            ${orgTotalCost.toFixed(4)}
                          </Typography>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {/* Totals Row */}
                  <TableRow sx={{ bgcolor: alpha(theme.palette.primary.main, 0.05) }}>
                    <TableCell colSpan={2}>
                      <Typography variant="body2" sx={{
                        fontWeight: 700
                      }}>
                        Total
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 600,
                          color: '#10B981'
                        }}>
                        {(() => {
                          const count = data.filter(org => org.subscription?.status === 'active').length;
                          return `${count} subscriber${count !== 1 ? 's' : ''}`;
                        })()}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 600,
                          color: '#6366F1'
                        }}>
                        {data.reduce((sum, org) => sum + (org.userCount || 0), 0)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" sx={{
                        fontWeight: 600
                      }}>{displayedTotalCalls.toLocaleString()}</Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" sx={{
                        fontWeight: 600
                      }}>
                        ${totalApiCost.toFixed(4)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 600,
                          color: '#00E599'
                        }}>
                        ${displayedNeonCost.toFixed(4)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 600,
                          color: '#10B981'
                        }}>
                        ${displayedEmailCost.toFixed(4)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 600,
                          color: '#4285F4'
                        }}>
                        ${displayedMapsCost.toFixed(4)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" sx={{
                        fontWeight: 700
                      }}>
                        ${(totalApiCost + displayedNeonCost + displayedEmailCost + displayedMapsCost).toFixed(4)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                </>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </CardContent>
    </Card>
  );
};

// ==============================|| NEON DATABASE USAGE ||============================== //

const NeonUsageCard = ({ data, loading, proportionalShare = 1, organizationName = null }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {[1, 2, 3, 4].map((i) => (
              <Grid
                key={i}
                size={{
                  xs: 6,
                  md: 3
                }}>
                <Skeleton variant="rectangular" height={120} />
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </Card>
    );
  }

  if (!data?.configured) {
    return (
      <Card>
        <CardContent>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              mb: 2
            }}>
            <DatabaseOutlined style={{ fontSize: 24, color: '#00E599' }} />
            <Typography variant="h6">Neon Database Usage</Typography>
          </Stack>
          <Typography sx={{
            color: "text.secondary"
          }}>
            {data?.message || 'Neon API not configured. Add NEON_API_KEY to environment variables.'}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  const rawMetrics = data.metrics || {};
  const limits = data.limits || {};
  const rawCosts = data.costs || {};
  const pricing = data.pricing || {};

  // Calculate proportional metrics and costs when filtering by organization
  const metrics = {
    computeHours: proportionalShare < 1
      ? (parseFloat(rawMetrics.computeHours || 0) * proportionalShare).toFixed(2)
      : rawMetrics.computeHours,
    storageSizeGB: proportionalShare < 1
      ? (parseFloat(rawMetrics.storageSizeGB || 0) * proportionalShare).toFixed(4)
      : rawMetrics.storageSizeGB,
    writtenDataGB: proportionalShare < 1
      ? (parseFloat(rawMetrics.writtenDataGB || 0) * proportionalShare).toFixed(4)
      : rawMetrics.writtenDataGB,
    dataTransferGB: proportionalShare < 1
      ? (parseFloat(rawMetrics.dataTransferGB || 0) * proportionalShare).toFixed(4)
      : rawMetrics.dataTransferGB
  };

  const costs = {
    compute: {
      ...rawCosts.compute,
      cost: (rawCosts.compute?.cost || 0) * proportionalShare
    },
    storage: {
      ...rawCosts.storage,
      cost: (rawCosts.storage?.cost || 0) * proportionalShare
    },
    writtenData: {
      ...rawCosts.writtenData,
      cost: (rawCosts.writtenData?.cost || 0) * proportionalShare
    },
    dataTransfer: {
      ...rawCosts.dataTransfer,
      cost: (rawCosts.dataTransfer?.cost || 0) * proportionalShare
    },
    total: (rawCosts.total || 0) * proportionalShare
  };

  // Calculate percentages for progress bars
  // When filtering by org, show percentage of total usage (not of limits)
  const computePercent = proportionalShare < 1
    ? proportionalShare * 100
    : (limits.computeHours > 0
      ? Math.min((parseFloat(rawMetrics.computeHours || 0) / limits.computeHours) * 100, 100)
      : 0);
  const storagePercent = proportionalShare < 1
    ? proportionalShare * 100
    : (limits.storageGB > 0
      ? Math.min((parseFloat(rawMetrics.storageSizeGB || 0) / limits.storageGB) * 100, 100)
      : 0);

  const getProgressColor = (percent) => {
    if (percent >= 90) return 'error';
    if (percent >= 70) return 'warning';
    return 'success';
  };

  const formatCost = (cost) => {
    if (cost === 0) return '$0.00';
    if (cost < 0.01) return `$${cost.toFixed(4)}`;
    return `$${cost.toFixed(2)}`;
  };

  return (
    <Card>
      <CardContent>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mb: 3
          }}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <DatabaseOutlined style={{ fontSize: 24, color: '#00E599' }} />
            <Typography variant="h6">Neon Database Usage</Typography>
            <Tooltip
              title={
                <Box sx={{ p: 1 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
                    Neon Launch Plan Pricing
                  </Typography>
                  <Table size="small" sx={{ '& td, & th': { border: 0, py: 0.5, px: 1, color: 'inherit' } }}>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 600 }}>Metric</TableCell>
                        <TableCell sx={{ fontWeight: 600 }}>Rate</TableCell>
                        <TableCell sx={{ fontWeight: 600 }}>Free Tier</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      <TableRow>
                        <TableCell>Compute</TableCell>
                        <TableCell>$0.0255/hr</TableCell>
                        <TableCell>100 hrs</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Storage</TableCell>
                        <TableCell>$0.12/GB/mo</TableCell>
                        <TableCell>0.5 GB</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Written Data</TableCell>
                        <TableCell>$0.096/GB</TableCell>
                        <TableCell>-</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Data Transfer</TableCell>
                        <TableCell>$0.09/GB</TableCell>
                        <TableCell>-</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </Box>
              }
              arrow
              placement="right"
            >
              <IconButton size="small" sx={{ ml: 0.5 }}>
                <InfoCircleOutlined style={{ fontSize: 16, color: theme.palette.text.secondary }} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Stack direction="row" spacing={2} sx={{
            alignItems: "center"
          }}>
            {organizationName && (
              <Chip
                label={organizationName}
                size="small"
                color="info"
                variant="outlined"
              />
            )}
            {costs.total !== undefined && (
              <Chip
                label={`Est. Cost: ${formatCost(costs.total)}${proportionalShare < 1 ? ` (${(proportionalShare * 100).toFixed(1)}%)` : ''}`}
                size="small"
                color={costs.total > 0 ? 'warning' : 'success'}
              />
            )}
            {data.project && (
              <Chip
                label={data.project.name || data.project.id}
                size="small"
                variant="outlined"
              />
            )}
          </Stack>
        </Stack>

        <Grid container spacing={3}>
          {/* Compute Hours */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.primary.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <ClockCircleOutlined style={{ color: theme.palette.primary.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Compute</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {metrics.computeHours || '0'}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1 ? `of ${rawMetrics.computeHours || 0}` : `/ ${limits.computeHours}`} CU-hrs
              </Typography>
              <LinearProgress
                variant="determinate"
                value={computePercent}
                color={getProgressColor(computePercent)}
                sx={{ mt: 1, height: 6, borderRadius: 3 }}
              />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ${pricing.computePerHour}/hr
                </Typography>
                {proportionalShare < 1 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "info.main",
                      fontWeight: "medium"
                    }}>
                    {(proportionalShare * 100).toFixed(1)}% share
                  </Typography>
                ) : costs.compute?.overage > 0 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "error.main",
                      fontWeight: "medium"
                    }}>
                    +{costs.compute.overage.toFixed(1)}h → {formatCost(costs.compute.cost)}
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{
                    color: "success.main"
                  }}>
                    Free tier
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Grid>

          {/* Storage */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.success.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <CloudServerOutlined style={{ color: theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Storage</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {metrics.storageSizeGB || '0'}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1 ? `of ${rawMetrics.storageSizeGB || 0}` : `/ ${limits.storageGB}`} GB
              </Typography>
              <LinearProgress
                variant="determinate"
                value={storagePercent}
                color={getProgressColor(storagePercent)}
                sx={{ mt: 1, height: 6, borderRadius: 3 }}
              />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ${pricing.storagePerGBMonth}/GB/mo
                </Typography>
                {proportionalShare < 1 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "info.main",
                      fontWeight: "medium"
                    }}>
                    {(proportionalShare * 100).toFixed(1)}% share
                  </Typography>
                ) : costs.storage?.overage > 0 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "error.main",
                      fontWeight: "medium"
                    }}>
                    +{costs.storage.overage.toFixed(3)}GB → {formatCost(costs.storage.cost)}
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{
                    color: "success.main"
                  }}>
                    Free tier
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Grid>

          {/* Written Data */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.warning.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <SwapOutlined style={{ color: theme.palette.warning.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Written Data</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {metrics.writtenDataGB || '0'}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1 ? `of ${rawMetrics.writtenDataGB || 0} GB` : 'GB this period'}
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ${pricing.writtenDataPerGB}/GB
                </Typography>
                {proportionalShare < 1 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "info.main",
                      fontWeight: "medium"
                    }}>
                    {(proportionalShare * 100).toFixed(1)}% share
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{ color: costs.writtenData?.cost > 0 ? 'warning.main' : 'text.secondary',
                    fontWeight: costs.writtenData?.cost > 0 ? 'medium' : 'normal'
                  }}>
                    {formatCost(costs.writtenData?.cost || 0)}
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Grid>

          {/* Data Transfer */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.info.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <ThunderboltOutlined style={{ color: theme.palette.info.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Data Transfer</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {metrics.dataTransferGB || '0'}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1 ? `of ${rawMetrics.dataTransferGB || 0} GB` : 'GB this period'}
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ${pricing.dataTransferPerGB}/GB
                </Typography>
                {proportionalShare < 1 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "info.main",
                      fontWeight: "medium"
                    }}>
                    {(proportionalShare * 100).toFixed(1)}% share
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{ color: costs.dataTransfer?.cost > 0 ? 'warning.main' : 'text.secondary',
                    fontWeight: costs.dataTransfer?.cost > 0 ? 'medium' : 'normal'
                  }}>
                    {formatCost(costs.dataTransfer?.cost || 0)}
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Grid>
        </Grid>

        {data.billingPeriod && (
          <Typography
            variant="caption"
            sx={{
              color: "text.secondary",
              display: 'block',
              mt: 2,
              textAlign: 'right'
            }}>
            Billing period: {new Date(data.billingPeriod.start).toLocaleDateString()} - {new Date(data.billingPeriod.end).toLocaleDateString()}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
};

// ==============================|| RESEND EMAIL SERVICE USAGE ||============================== //

const ResendUsageCard = ({ data, loading, proportionalShare = 1, organizationName = null }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {[1, 2, 3, 4].map((i) => (
              <Grid
                key={i}
                size={{
                  xs: 6,
                  md: 3
                }}>
                <Skeleton variant="rectangular" height={120} />
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </Card>
    );
  }

  if (!data?.configured) {
    return (
      <Card>
        <CardContent>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              mb: 2
            }}>
            <MailOutlined style={{ fontSize: 24, color: '#10B981' }} />
            <Typography variant="h6">Resend Email Service</Typography>
          </Stack>
          <Typography sx={{
            color: "text.secondary"
          }}>
            {data?.message || 'Resend API key not configured. Add RESEND_API_KEY to environment variables.'}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  const metrics = data.metrics || {};
  const costs = data.costs || {};
  const pricing = data.pricing || {};
  const byAction = data.byAction || [];

  // Apply proportional share when filtering by organization
  const displayMetrics = {
    totalEmails: proportionalShare < 1
      ? Math.round((metrics.totalEmails || 0) * proportionalShare)
      : metrics.totalEmails || 0,
    totalCalls: proportionalShare < 1
      ? Math.round((metrics.totalCalls || 0) * proportionalShare)
      : metrics.totalCalls || 0,
    successRate: metrics.successRate || 100
  };

  const displayCosts = {
    total: (costs.estimated || 0) * proportionalShare
  };

  // Calculate email usage percentage
  const emailPercent = proportionalShare < 1
    ? proportionalShare * 100
    : (costs.emails?.freeLimit > 0
      ? Math.min(((metrics.totalEmails || 0) / costs.emails.freeLimit) * 100, 100)
      : 0);

  const getProgressColor = (percent) => {
    if (percent >= 90) return 'error';
    if (percent >= 70) return 'warning';
    return 'success';
  };

  const formatCost = (cost) => {
    if (cost === 0) return '$0.00';
    if (cost < 0.01) return `$${cost.toFixed(4)}`;
    return `$${cost.toFixed(2)}`;
  };

  return (
    <Card>
      <CardContent>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mb: 3
          }}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <MailOutlined style={{ fontSize: 24, color: '#10B981' }} />
            <Typography variant="h6">Resend Email Service</Typography>
            <Tooltip
              title={
                <Box sx={{ p: 1 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
                    Resend Pricing
                  </Typography>
                  <Table size="small" sx={{ '& td, & th': { border: 0, py: 0.5, px: 1, color: 'inherit' } }}>
                    <TableBody>
                      <TableRow>
                        <TableCell>Per Email</TableCell>
                        <TableCell>${pricing.perEmail}/email</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Free Tier</TableCell>
                        <TableCell>{costs.emails?.freeLimit?.toLocaleString() || 3000} emails/mo</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </Box>
              }
              arrow
              placement="right"
            >
              <IconButton size="small" sx={{ ml: 0.5 }}>
                <InfoCircleOutlined style={{ fontSize: 16, color: theme.palette.text.secondary }} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Stack direction="row" spacing={2} sx={{
            alignItems: "center"
          }}>
            {organizationName && (
              <Chip
                label={organizationName}
                size="small"
                color="info"
                variant="outlined"
              />
            )}
            {displayCosts.total !== undefined && (
              <Chip
                label={`Est. Cost: ${formatCost(displayCosts.total)}${proportionalShare < 1 ? ` (${(proportionalShare * 100).toFixed(1)}%)` : ''}`}
                size="small"
                color={displayCosts.total > 0 ? 'warning' : 'success'}
              />
            )}
          </Stack>
        </Stack>

        <Grid container spacing={3}>
          {/* Emails Sent */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.success.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <SendOutlined style={{ color: theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Emails Sent</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {displayMetrics.totalEmails.toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1
                  ? `of ${(metrics.totalEmails || 0).toLocaleString()}`
                  : `All time (${metrics.currentMonthEmails || 0} this month)`}
              </Typography>
              <LinearProgress
                variant="determinate"
                value={emailPercent}
                color={getProgressColor(emailPercent)}
                sx={{ mt: 1, height: 6, borderRadius: 3 }}
              />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ${pricing.perEmail}/email
                </Typography>
                {proportionalShare < 1 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "info.main",
                      fontWeight: "medium"
                    }}>
                    {(proportionalShare * 100).toFixed(1)}% share
                  </Typography>
                ) : costs.emails?.overage > 0 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "error.main",
                      fontWeight: "medium"
                    }}>
                    +{costs.emails.overage.toLocaleString()} → {formatCost(costs.emails.cost)}
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{
                    color: "success.main"
                  }}>
                    Free tier
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Grid>

          {/* API Calls */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.primary.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <ApiOutlined style={{ color: theme.palette.primary.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>API Calls</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {displayMetrics.totalCalls.toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1 ? `of ${(metrics.totalCalls || 0).toLocaleString()}` : `All time (${metrics.currentMonthCalls || 0} this month)`}
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  Send requests
                </Typography>
                {proportionalShare < 1 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "info.main",
                      fontWeight: "medium"
                    }}>
                    {(proportionalShare * 100).toFixed(1)}% share
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{
                    color: "text.secondary"
                  }}>
                    {byAction.length} action types
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Grid>

          {/* Success Rate */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(parseFloat(metrics.successRate) >= 90 ? theme.palette.success.main : theme.palette.warning.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <CheckCircleOutlined style={{ color: parseFloat(metrics.successRate) >= 90 ? theme.palette.success.main : theme.palette.warning.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Success Rate</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {metrics.successRate}%
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                based on send results
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "success.main"
                }}>
                  {metrics.delivered || 0} successful
                </Typography>
                <Typography sx={{ color: (metrics.bounced || 0) > 0 ? 'error.main' : 'text.secondary' }} variant="caption">
                  {metrics.bounced || 0} failed
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* By Action */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.info.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <MailOutlined style={{ color: theme.palette.info.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>By Action</Typography>
              </Stack>
              <Stack spacing={0.5}>
                {byAction.length === 0 ? (
                  <Typography variant="caption" sx={{
                    color: "text.secondary"
                  }}>No actions tracked</Typography>
                ) : (
                  byAction.slice(0, 4).map((action, idx) => (
                    <Stack key={idx} direction="row" sx={{
                      justifyContent: "space-between"
                    }}>
                      <Typography
                        variant="caption"
                        sx={{
                          color: "text.secondary",
                          textTransform: 'capitalize'
                        }}>
                        {action.action?.replace(/_/g, ' ') || 'Unknown'}
                      </Typography>
                      <Typography variant="caption" sx={{
                        fontWeight: 500
                      }}>
                        {action.emails || 0} emails
                      </Typography>
                    </Stack>
                  ))
                )}
              </Stack>
            </Paper>
          </Grid>
        </Grid>

        {data.billingPeriod && (
          <Typography
            variant="caption"
            sx={{
              color: "text.secondary",
              display: 'block',
              mt: 2,
              textAlign: 'right'
            }}>
            Billing period: {new Date(data.billingPeriod.start).toLocaleDateString()} - {new Date(data.billingPeriod.end).toLocaleDateString()}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
};

// ==============================|| GOOGLE MAPS API USAGE ||============================== //

const MapsUsageCard = ({ data, loading, proportionalShare = 1, organizationName = null }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {[1, 2, 3, 4].map((i) => (
              <Grid
                key={i}
                size={{
                  xs: 6,
                  md: 3
                }}>
                <Skeleton variant="rectangular" height={120} />
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </Card>
    );
  }

  if (!data?.configured) {
    return (
      <Card>
        <CardContent>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              mb: 2
            }}>
            <EnvironmentOutlined style={{ fontSize: 24, color: '#4285F4' }} />
            <Typography variant="h6">Google Maps API</Typography>
          </Stack>
          <Typography sx={{
            color: "text.secondary"
          }}>
            {data?.message || 'Google Maps API key not configured. Add GOOGLE_MAPS_API_KEY to environment variables.'}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  const metrics = data.metrics || {};
  const pricing = data.pricing || {};
  const byAction = data.byAction || [];

  // Apply proportional share when filtering by organization
  const displayMetrics = {
    totalCalls: proportionalShare < 1
      ? Math.round((metrics.totalCalls || 0) * proportionalShare)
      : metrics.totalCalls || 0,
    totalCost: proportionalShare < 1
      ? (metrics.totalCost || 0) * proportionalShare
      : metrics.totalCost || 0,
    autocomplete: {
      calls: proportionalShare < 1
        ? Math.round((metrics.autocomplete?.calls || 0) * proportionalShare)
        : metrics.autocomplete?.calls || 0,
      cost: proportionalShare < 1
        ? (metrics.autocomplete?.cost || 0) * proportionalShare
        : metrics.autocomplete?.cost || 0
    },
    placeDetails: {
      calls: proportionalShare < 1
        ? Math.round((metrics.placeDetails?.calls || 0) * proportionalShare)
        : metrics.placeDetails?.calls || 0,
      cost: proportionalShare < 1
        ? (metrics.placeDetails?.cost || 0) * proportionalShare
        : metrics.placeDetails?.cost || 0
    },
    mapLoad: {
      calls: proportionalShare < 1
        ? Math.round((metrics.mapLoad?.calls || 0) * proportionalShare)
        : metrics.mapLoad?.calls || 0,
      cost: proportionalShare < 1
        ? (metrics.mapLoad?.cost || 0) * proportionalShare
        : metrics.mapLoad?.cost || 0
    },
    successRate: metrics.successRate || '100.00'
  };

  const formatCost = (cost) => {
    if (cost === 0) return '$0.00';
    if (cost < 0.01) return `$${cost.toFixed(4)}`;
    return `$${cost.toFixed(2)}`;
  };

  return (
    <Card>
      <CardContent>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mb: 3
          }}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <EnvironmentOutlined style={{ fontSize: 24, color: '#4285F4' }} />
            <Typography variant="h6">Google Maps API</Typography>
            <Chip label="Timeline Feature" size="small" variant="outlined" color="info" />
            <Tooltip
              title={
                <Box sx={{ p: 1 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
                    Maps Pricing
                  </Typography>
                  <Table size="small" sx={{ '& td, & th': { border: 0, py: 0.5, px: 1, color: 'inherit' } }}>
                    <TableBody>
                      <TableRow>
                        <TableCell>Map Load</TableCell>
                        <TableCell>${pricing.mapLoad}/load</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Autocomplete</TableCell>
                        <TableCell>${pricing.autocomplete}/request</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Place Details</TableCell>
                        <TableCell>${pricing.placeDetails}/request</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </Box>
              }
              arrow
              placement="right"
            >
              <IconButton size="small" sx={{ ml: 0.5 }}>
                <InfoCircleOutlined style={{ fontSize: 16, color: theme.palette.text.secondary }} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Stack direction="row" spacing={2} sx={{
            alignItems: "center"
          }}>
            {organizationName && (
              <Chip
                label={organizationName}
                size="small"
                color="info"
                variant="outlined"
              />
            )}
            {displayMetrics.totalCost !== undefined && (
              <Chip
                label={`Est. Cost: ${formatCost(displayMetrics.totalCost)}${proportionalShare < 1 ? ` (${(proportionalShare * 100).toFixed(1)}%)` : ''}`}
                size="small"
                color={displayMetrics.totalCost > 0 ? 'warning' : 'success'}
              />
            )}
          </Stack>
        </Stack>

        <Grid container spacing={3}>
          {/* Total API Calls */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#4285F4', 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <ApiOutlined style={{ color: '#4285F4' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Total Calls</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {displayMetrics.totalCalls.toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1
                  ? `of ${(metrics.totalCalls || 0).toLocaleString()}`
                  : `All time (${metrics.currentMonthCalls || 0} this month)`}
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  API requests
                </Typography>
                {proportionalShare < 1 ? (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "info.main",
                      fontWeight: "medium"
                    }}>
                    {(proportionalShare * 100).toFixed(1)}% share
                  </Typography>
                ) : (
                  <Typography variant="caption" sx={{
                    fontWeight: 500
                  }}>
                    {formatCost(displayMetrics.totalCost)}
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Grid>

          {/* Map Load */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#4285F4', 0.08) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <EnvironmentOutlined style={{ color: '#4285F4' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Map Loads</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {displayMetrics.mapLoad.calls.toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1 ? `of ${(metrics.mapLoad?.calls || 0).toLocaleString()}` : 'Dynamic Maps'}
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ${pricing.mapLoad}/load
                </Typography>
                <Typography variant="caption" sx={{ color: displayMetrics.mapLoad.cost > 0 ? 'warning.main' : 'text.secondary',
                  fontWeight: 500
                }}>
                  {formatCost(displayMetrics.mapLoad.cost)}
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Autocomplete */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.success.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <EnvironmentOutlined style={{ color: theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Autocomplete</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {displayMetrics.autocomplete.calls.toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1 ? `of ${(metrics.autocomplete?.calls || 0).toLocaleString()}` : 'requests'}
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ${pricing.autocomplete}/req
                </Typography>
                <Typography variant="caption" sx={{ color: displayMetrics.autocomplete.cost > 0 ? 'warning.main' : 'text.secondary',
                  fontWeight: 500
                }}>
                  {formatCost(displayMetrics.autocomplete.cost)}
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Place Details */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.warning.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <EnvironmentOutlined style={{ color: theme.palette.warning.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Place Details</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {displayMetrics.placeDetails.calls.toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {proportionalShare < 1 ? `of ${(metrics.placeDetails?.calls || 0).toLocaleString()}` : 'requests'}
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ${pricing.placeDetails}/req
                </Typography>
                <Typography variant="caption" sx={{ color: displayMetrics.placeDetails.cost > 0 ? 'warning.main' : 'text.secondary',
                  fontWeight: 500
                }}>
                  {formatCost(displayMetrics.placeDetails.cost)}
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Success Rate */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(parseFloat(displayMetrics.successRate) >= 90 ? theme.palette.success.main : theme.palette.warning.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <CheckCircleOutlined style={{ color: parseFloat(displayMetrics.successRate) >= 90 ? theme.palette.success.main : theme.palette.warning.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Success Rate</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {displayMetrics.successRate}%
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                based on API responses
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "success.main"
                }}>
                  {metrics.successCalls || 0} successful
                </Typography>
                <Typography sx={{ color: (metrics.failedCalls || 0) > 0 ? 'error.main' : 'text.secondary' }} variant="caption">
                  {metrics.failedCalls || 0} failed
                </Typography>
              </Stack>
            </Paper>
          </Grid>
        </Grid>

        {data.billingPeriod && (
          <Typography
            variant="caption"
            sx={{
              color: "text.secondary",
              display: 'block',
              mt: 2,
              textAlign: 'right'
            }}>
            Billing period: {new Date(data.billingPeriod.start).toLocaleDateString()} - {new Date(data.billingPeriod.end).toLocaleDateString()}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
};

// ==============================|| WORKOS AUTH USAGE ||============================== //

const WorkosUsageCard = ({ data, loading }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {[1, 2, 3, 4].map((i) => (
              <Grid
                key={i}
                size={{
                  xs: 6,
                  md: 3
                }}>
                <Skeleton variant="rectangular" height={120} />
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </Card>
    );
  }

  if (!data || data.error) {
    return (
      <Card>
        <CardContent>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              mb: 2
            }}>
            <ApiOutlined style={{ fontSize: 24, color: '#6366F1' }} />
            <Typography variant="h6">WorkOS Authentication</Typography>
          </Stack>
          <Typography sx={{
            color: "text.secondary"
          }}>
            {data?.error || 'Failed to load WorkOS usage data.'}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  const metrics = data.metrics || {};
  const mau = data.mau || {};
  const costs = data.costs || {};

  const formatCost = (cost) => {
    if (!cost || cost === 0) return '$0.00';
    if (cost < 0.01) return `$${cost.toFixed(4)}`;
    return `$${cost.toFixed(2)}`;
  };

  const mauPercentage = mau.freeLimit > 0 ? ((mau.estimated || 0) / mau.freeLimit) * 100 : 0;

  return (
    <Card>
      <CardContent>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mb: 3
          }}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <ApiOutlined style={{ fontSize: 24, color: '#6366F1' }} />
            <Typography variant="h6">WorkOS Authentication</Typography>
            <Chip label="User Management" size="small" variant="outlined" color="secondary" />
            <Tooltip
              title={
                <Box sx={{ p: 1 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
                    WorkOS Pricing
                  </Typography>
                  <Table size="small" sx={{ '& td, & th': { border: 0, py: 0.5, px: 1, color: 'inherit' } }}>
                    <TableBody>
                      <TableRow>
                        <TableCell>Free Tier</TableCell>
                        <TableCell>1M MAU included</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Overage</TableCell>
                        <TableCell>$2,500/1M MAU</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Custom Domain</TableCell>
                        <TableCell>$99/month</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Audit Logs</TableCell>
                        <TableCell>$5/org/month</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </Box>
              }
              arrow
              placement="right"
            >
              <IconButton size="small" sx={{ ml: 0.5 }}>
                <InfoCircleOutlined style={{ fontSize: 16, color: theme.palette.text.secondary }} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Stack direction="row" spacing={2} sx={{
            alignItems: "center"
          }}>
            {mau.withinFreeLimit ? (
              <Chip label="Within Free Tier" size="small" color="success" />
            ) : (
              <Chip label={`Est. Cost: ${formatCost(costs.total)}`} size="small" color="warning" />
            )}
          </Stack>
        </Stack>

        <Grid container spacing={3}>
          {/* Total Users */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#6366F1', 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <CrownOutlined style={{ color: '#6366F1' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Total Users</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {(metrics.totalUsers || 0).toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Registered accounts
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  All time
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: "success.main",
                    fontWeight: "medium"
                  }}>
                  +{metrics.newUsersThisMonth || 0} this month
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* MAU (Monthly Active Users) */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#6366F1', 0.08) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <ThunderboltOutlined style={{ color: '#6366F1' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>MAU (Est.)</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {(mau.estimated || 0).toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Monthly Active Users
              </Typography>
              <Box sx={{ mt: 1 }}>
                <LinearProgress
                  variant="determinate"
                  value={Math.min(mauPercentage, 100)}
                  sx={{
                    height: 6,
                    borderRadius: 1,
                    bgcolor: alpha('#6366F1', 0.1),
                    '& .MuiLinearProgress-bar': {
                      bgcolor: mauPercentage > 80 ? theme.palette.warning.main : '#6366F1'
                    }
                  }}
                />
              </Box>
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {mauPercentage.toFixed(4)}% of free tier
                </Typography>
                <Typography variant="caption" sx={{
                  fontWeight: 500
                }}>
                  {(mau.freeLimit || 0).toLocaleString()} limit
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Organizations */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#6366F1', 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <BankOutlined style={{ color: '#6366F1' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Organizations</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {(metrics.totalOrganizations || 0).toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Active organizations
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  Avg users/org
                </Typography>
                <Typography variant="caption" sx={{
                  fontWeight: 500
                }}>
                  {metrics.avgUsersPerOrg || 0}
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Active Users */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#6366F1', 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <CheckCircleOutlined style={{ color: theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Active (30d)</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {(metrics.activeUsers || 0).toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Logged in last 30 days
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  Activity rate
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 500,
                    color: "success.main"
                  }}>
                  {metrics.totalUsers > 0 ? ((metrics.activeUsers / metrics.totalUsers) * 100).toFixed(1) : 0}%
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Cost Breakdown */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(costs.total > 0 ? theme.palette.warning.main : theme.palette.success.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <DollarOutlined style={{ color: costs.total > 0 ? theme.palette.warning.main : theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Est. Cost</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {formatCost(costs.total)}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Monthly estimate
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {costs.mau > 0 ? `MAU: ${formatCost(costs.mau)}` : 'Within free tier'}
                </Typography>
                <Typography variant="caption" sx={{ color: costs.total > 0 ? 'warning.main' : 'success.main',
                  fontWeight: 500
                }}>
                  {costs.total > 0 ? 'Overage' : 'Free'}
                </Typography>
              </Stack>
            </Paper>
          </Grid>
        </Grid>

        {/* Additional Info */}
        <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
          <Grid container spacing={2}>
            <Grid
              size={{
                xs: 12,
                md: 6
              }}>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                <strong>Cost Breakdown:</strong> MAU: {formatCost(costs.mau)} | Custom Domain: {costs.breakdown?.customDomainRate} | Audit Logs: {costs.breakdown?.auditLogsRate}
              </Typography>
            </Grid>
            <Grid
              size={{
                xs: 12,
                md: 6
              }}>
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  textAlign: { md: 'right' },
                  display: 'block'
                }}>
                Data source: {data.dataSource || 'database'}
              </Typography>
            </Grid>
          </Grid>
        </Box>
      </CardContent>
    </Card>
  );
};

// ==============================|| STRIPE BILLING ANALYTICS ||============================== //

const StripeUsageCard = ({ data, loading }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {[1, 2, 3, 4, 5].map((i) => (
              <Grid
                key={i}
                size={{
                  xs: 6,
                  md: 2.4
                }}>
                <Skeleton variant="rectangular" height={120} />
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </Card>
    );
  }

  if (!data || data.error) {
    return (
      <Card>
        <CardContent>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              mb: 2
            }}>
            <DollarOutlined style={{ fontSize: 24, color: '#635BFF' }} />
            <Typography variant="h6">Stripe Billing</Typography>
          </Stack>
          <Typography sx={{
            color: "text.secondary"
          }}>
            {data?.error || 'Failed to load Stripe analytics.'}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  const metrics = data.metrics || {};
  const revenue = data.revenue || {};
  const growth = data.growth || {};
  const planDistribution = data.planDistribution || [];

  const formatCurrency = (amount) => {
    if (!amount || amount === 0) return '$0';
    return `$${amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
  };

  return (
    <Card>
      <CardContent>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mb: 3
          }}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <DollarOutlined style={{ fontSize: 24, color: '#635BFF' }} />
            <Typography variant="h6">Stripe Billing</Typography>
            <Chip label="Subscriptions" size="small" variant="outlined" sx={{ borderColor: '#635BFF', color: '#635BFF' }} />
            <Tooltip
              title={
                <Box sx={{ p: 1 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
                    Subscription Metrics
                  </Typography>
                  <Typography variant="caption" sx={{
                    display: "block"
                  }}>MRR = Monthly Recurring Revenue</Typography>
                  <Typography variant="caption" sx={{
                    display: "block"
                  }}>ARR = Annual Recurring Revenue (MRR × 12)</Typography>
                </Box>
              }
              arrow
              placement="right"
            >
              <IconButton size="small" sx={{ ml: 0.5 }}>
                <InfoCircleOutlined style={{ fontSize: 16, color: theme.palette.text.secondary }} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Stack direction="row" spacing={2} sx={{
            alignItems: "center"
          }}>
            {data.stripeBalance && (
              <Chip
                label={`Balance: ${formatCurrency(data.stripeBalance.available)}`}
                size="small"
                color="success"
              />
            )}
            <Chip
              label={`${metrics.active || 0} Active`}
              size="small"
              sx={{ bgcolor: alpha('#635BFF', 0.1), color: '#635BFF' }}
            />
          </Stack>
        </Stack>

        <Grid container spacing={3}>
          {/* MRR */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#635BFF', 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <DollarOutlined style={{ color: '#635BFF' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>MRR</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {formatCurrency(revenue.mrr)}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Monthly Recurring Revenue
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {revenue.monthlySubscriptions || 0} monthly
                </Typography>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {revenue.annualSubscriptions || 0} annual
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* ARR */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#635BFF', 0.08) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <ArrowUpOutlined style={{ color: theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>ARR</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {formatCurrency(revenue.arr)}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Annual Recurring Revenue
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  Projected yearly
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 500,
                    color: "success.main"
                  }}>
                  MRR × 12
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Active Subscribers */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.success.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <CheckCircleOutlined style={{ color: theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Active</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {metrics.active || 0}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Active subscriptions
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {metrics.trialing || 0} trialing
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: "success.main",
                    fontWeight: 500
                  }}>
                  {metrics.conversionRate}% conversion
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Growth This Month */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(growth.netGrowth >= 0 ? theme.palette.success.main : theme.palette.error.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                {growth.netGrowth >= 0 ? (
                  <ArrowUpOutlined style={{ color: theme.palette.success.main }} />
                ) : (
                  <ArrowDownOutlined style={{ color: theme.palette.error.main }} />
                )}
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Growth</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5, color: growth.netGrowth >= 0 ? 'success.main' : 'error.main' }}>
                {growth.netGrowth >= 0 ? '+' : ''}{growth.netGrowth || 0}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Net this month
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "success.main"
                }}>
                  +{growth.newThisMonth || 0} new
                </Typography>
                <Typography variant="caption" sx={{
                  color: "error.main"
                }}>
                  -{growth.churnedThisMonth || 0} churned
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Churn/Status */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.warning.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <CloseCircleOutlined style={{ color: theme.palette.warning.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Status</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {metrics.total || 0}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Total subscriptions
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "warning.main"
                }}>
                  {metrics.pastDue || 0} past due
                </Typography>
                <Typography variant="caption" sx={{
                  color: "error.main"
                }}>
                  {metrics.canceled || 0} canceled
                </Typography>
              </Stack>
            </Paper>
          </Grid>
        </Grid>

        {/* Plan Distribution */}
        {planDistribution.length > 0 && (
          <Box sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="subtitle2" sx={{ mb: 2 }}>Plan Distribution</Typography>
            <Stack direction="row" spacing={2} useFlexGap sx={{
              flexWrap: "wrap"
            }}>
              {planDistribution.map((plan) => (
                <Chip
                  key={plan.planId}
                  label={`${plan.planName}: ${plan.count}`}
                  size="small"
                  sx={{ bgcolor: alpha('#635BFF', 0.1) }}
                />
              ))}
            </Stack>
          </Box>
        )}

        {/* Recent Activity */}
        {data.recentSubscriptions?.length > 0 && (
          <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="caption" sx={{
              color: "text.secondary"
            }}>
              Recent: {data.recentSubscriptions.slice(0, 3).map(s => s.organizationName).join(', ')}
              {data.recentSubscriptions.length > 3 && ` +${data.recentSubscriptions.length - 3} more`}
            </Typography>
          </Box>
        )}
      </CardContent>
    </Card>
  );
};

// ==============================|| R2 STORAGE USAGE CARD ||============================== //

// ==============================|| GEMINI AI USAGE CARD ||============================== //

const GeminiUsageCard = ({ data, loading }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {[1, 2, 3, 4].map((i) => (
              <Grid
                key={i}
                size={{
                  xs: 6,
                  md: 3
                }}>
                <Skeleton variant="rectangular" height={120} />
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </Card>
    );
  }

  if (!data || data.error) {
    return (
      <Card>
        <CardContent>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              mb: 2
            }}>
            <RobotOutlined style={{ fontSize: 24, color: '#8B5CF6' }} />
            <Typography variant="h6">Gemini AI</Typography>
          </Stack>
          <Typography sx={{
            color: "text.secondary"
          }}>
            {data?.error || 'Failed to load Gemini AI analytics.'}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  const metrics = data.metrics || {};
  const tokens = data.tokens || {};
  const costs = data.costs || {};
  const performance = data.performance || {};
  const byAction = data.byAction || [];
  const topUsers = data.topUsers || [];

  const formatTokens = (num) => {
    if (!num || num === 0) return '0';
    if (num >= 1000000) return (num / 1000000).toFixed(2) + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return num.toLocaleString();
  };

  return (
    <Card>
      <CardContent>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mb: 3
          }}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <RobotOutlined style={{ fontSize: 24, color: '#8B5CF6' }} />
            <Typography variant="h6">Gemini AI</Typography>
            <Chip label={data.model || 'gemini-2.5-flash-lite'} size="small" variant="outlined" sx={{ borderColor: '#8B5CF6', color: '#8B5CF6' }} />
            <Tooltip
              title={
                <Box sx={{ p: 1 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
                    Gemini Pricing
                  </Typography>
                  <Typography variant="caption" sx={{
                    display: "block"
                  }}>Input: $0.075/1M tokens</Typography>
                  <Typography variant="caption" sx={{
                    display: "block"
                  }}>Output: $0.30/1M tokens</Typography>
                </Box>
              }
              arrow
              placement="right"
            >
              <IconButton size="small" sx={{ ml: 0.5 }}>
                <InfoCircleOutlined style={{ fontSize: 16, color: theme.palette.text.secondary }} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Stack direction="row" spacing={2} sx={{
            alignItems: "center"
          }}>
            {data.configured && (
              <Chip
                icon={<CheckCircleOutlined style={{ fontSize: 14 }} />}
                label="Connected"
                size="small"
                sx={{ bgcolor: alpha(theme.palette.success.main, 0.1), color: theme.palette.success.main }}
              />
            )}
            {metrics.successRate >= 95 && (
              <Chip
                label={`${metrics.successRate}% success`}
                size="small"
                sx={{ bgcolor: alpha(theme.palette.success.main, 0.1), color: theme.palette.success.main }}
              />
            )}
          </Stack>
        </Stack>

        <Grid container spacing={3}>
          {/* Total Requests */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#8B5CF6', 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <ThunderboltOutlined style={{ color: '#8B5CF6' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Requests</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {(metrics.requestsThisMonth || 0).toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                This month
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {(metrics.totalRequests || 0).toLocaleString()} total
                </Typography>
                {metrics.momGrowth !== 0 && (
                  <Typography
                    variant="caption"
                    sx={{
                      color: metrics.momGrowth > 0 ? theme.palette.success.main : theme.palette.error.main,
                      fontWeight: 500
                    }}
                  >
                    {metrics.momGrowth > 0 ? <ArrowUpOutlined /> : <ArrowDownOutlined />}
                    {Math.abs(metrics.momGrowth)}%
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Grid>

          {/* Tokens Used */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#8B5CF6', 0.08) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <FireOutlined style={{ color: '#8B5CF6' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Tokens</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {formatTokens(tokens.thisMonth?.total || 0)}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                This month
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  In: {formatTokens(tokens.thisMonth?.input || 0)}
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: "#8B5CF6",
                    fontWeight: 500
                  }}>
                  Out: {formatTokens(tokens.thisMonth?.output || 0)}
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Average Response Time */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.info.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <ClockCircleOutlined style={{ color: theme.palette.info.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Avg Response</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {performance.avgDurationMs ? `${(performance.avgDurationMs / 1000).toFixed(1)}s` : '—'}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Response time
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {metrics.successfulRequests || 0} successful
                </Typography>
                <Typography
                  variant="caption"
                  sx={{ color: metrics.failedRequests > 0 ? 'error.main' : 'success.main',
                    fontWeight: 500
                  }}
                >
                  {metrics.failedRequests || 0} failed
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Cost This Month */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.success.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <DollarOutlined style={{ color: theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Cost</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                ${(costs.thisMonth || 0).toFixed(4)}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                This month
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  All time: ${(costs.allTime || 0).toFixed(4)}
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: "success.main",
                    fontWeight: 500
                  }}>
                  {formatTokens(tokens.allTime?.total || 0)} tokens
                </Typography>
              </Stack>
            </Paper>
          </Grid>
        </Grid>

        {/* Actions Breakdown */}
        {byAction.length > 0 && (
          <Box sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="subtitle2" sx={{ mb: 2 }}>Usage by Action (Last 30 days)</Typography>
            <Stack direction="row" spacing={2} useFlexGap sx={{
              flexWrap: "wrap"
            }}>
              {byAction.map((action) => (
                <Chip
                  key={action.action}
                  label={`${action.action}: ${action.count} (${formatTokens(action.tokens)} tokens)`}
                  size="small"
                  sx={{ bgcolor: alpha('#8B5CF6', 0.1) }}
                />
              ))}
            </Stack>
          </Box>
        )}

        {/* Top Users */}
        {topUsers.length > 0 && (
          <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="subtitle2" sx={{ mb: 2 }}>Top Users (Last 30 days)</Typography>
            <Stack direction="row" spacing={2} useFlexGap sx={{
              flexWrap: "wrap"
            }}>
              {topUsers.slice(0, 5).map((user) => (
                <Chip
                  key={user.userId}
                  label={`${user.userName}: ${user.count} requests`}
                  size="small"
                  variant="outlined"
                  sx={{ borderColor: alpha('#8B5CF6', 0.3) }}
                />
              ))}
            </Stack>
          </Box>
        )}
      </CardContent>
    </Card>
  );
};

// ==============================|| R2 STORAGE USAGE CARD ||============================== //

const R2UsageCard = ({ data, loading }) => {
  const theme = useTheme();

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Skeleton variant="text" width={200} sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {[1, 2, 3, 4].map((i) => (
              <Grid
                key={i}
                size={{
                  xs: 6,
                  md: 3
                }}>
                <Skeleton variant="rectangular" height={120} />
              </Grid>
            ))}
          </Grid>
        </CardContent>
      </Card>
    );
  }

  if (!data || data.error) {
    return (
      <Card>
        <CardContent>
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              mb: 2
            }}>
            <CloudUploadOutlined style={{ fontSize: 24, color: '#F59E0B' }} />
            <Typography variant="h6">Cloudflare R2 Storage</Typography>
          </Stack>
          <Typography sx={{
            color: "text.secondary"
          }}>
            {data?.error || 'Failed to load R2 storage analytics.'}
          </Typography>
        </CardContent>
      </Card>
    );
  }

  const usage = data.usage || {};
  const costs = data.costs || {};
  const bucket = data.bucket || {};
  const byAction = data.byAction || [];

  const formatBytes = (bytes) => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  return (
    <Card>
      <CardContent>
        <Stack
          direction="row"
          sx={{
            alignItems: "center",
            justifyContent: "space-between",
            mb: 3
          }}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <CloudUploadOutlined style={{ fontSize: 24, color: '#F59E0B' }} />
            <Typography variant="h6">Cloudflare R2 Storage</Typography>
            <Chip label="Object Storage" size="small" variant="outlined" sx={{ borderColor: '#F59E0B', color: '#F59E0B' }} />
            <Tooltip
              title={
                <Box sx={{ p: 1 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
                    R2 Pricing
                  </Typography>
                  <Typography variant="caption" sx={{
                    display: "block"
                  }}>Storage: $0.015/GB/month</Typography>
                  <Typography variant="caption" sx={{
                    display: "block"
                  }}>Class A ops (writes): $4.50/million</Typography>
                  <Typography variant="caption" sx={{
                    display: "block"
                  }}>Class B ops (reads): $0.36/million</Typography>
                  <Typography variant="caption" sx={{
                    display: "block"
                  }}>Egress: Free!</Typography>
                </Box>
              }
              arrow
              placement="right"
            >
              <IconButton size="small" sx={{ ml: 0.5 }}>
                <InfoCircleOutlined style={{ fontSize: 16, color: theme.palette.text.secondary }} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Stack direction="row" spacing={2} sx={{
            alignItems: "center"
          }}>
            {bucket.name && (
              <Chip
                label={bucket.name}
                size="small"
                sx={{ bgcolor: alpha('#F59E0B', 0.1), color: '#F59E0B' }}
              />
            )}
          </Stack>
        </Stack>

        <Grid container spacing={3}>
          {/* Storage Size */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#F59E0B', 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <DatabaseOutlined style={{ color: '#F59E0B' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Storage</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {bucket.totalSizeMB
                  ? (bucket.totalSizeMB >= 1024 ? `${bucket.totalSizeGB.toFixed(2)} GB` : `${bucket.totalSizeMB.toFixed(2)} MB`)
                  : formatBytes(usage.totalBytesUploaded)}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Total data stored
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {bucket.objectCount || bucket.uploadCount || 0} objects
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: "success.main",
                    fontWeight: 500
                  }}>
                  Free egress
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Operations This Month */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#F59E0B', 0.08) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <SwapOutlined style={{ color: '#F59E0B' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Operations</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                {(usage.operationsThisMonth || 0).toLocaleString()}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                This month
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  {(usage.totalOperations || 0).toLocaleString()} total
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: "#F59E0B",
                    fontWeight: 500
                  }}>
                  Uploads/reads
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Storage Cost */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha(theme.palette.success.main, 0.05) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <DollarOutlined style={{ color: theme.palette.success.main }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Storage Cost</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                ${(costs.storage || 0).toFixed(4)}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                Monthly estimate
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  $0.015/GB
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: "success.main",
                    fontWeight: 500
                  }}>
                  {bucket.totalSizeMB
                    ? (bucket.totalSizeMB >= 1024 ? `${bucket.totalSizeGB.toFixed(2)} GB` : `${bucket.totalSizeMB.toFixed(2)} MB`)
                    : `${usage.totalGBUploaded?.toFixed(3) || 0} GB`}
                </Typography>
              </Stack>
            </Paper>
          </Grid>

          {/* Total Cost */}
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 3
            }}>
            <Paper sx={{ p: 2, bgcolor: alpha('#F59E0B', 0.1) }}>
              <Stack
                direction="row"
                spacing={1}
                sx={{
                  alignItems: "center",
                  mb: 1
                }}>
                <BankOutlined style={{ color: '#F59E0B' }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>Total Cost</Typography>
              </Stack>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                ${(costs.total || 0).toFixed(4)}
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                This month
              </Typography>
              <Box sx={{ mt: 1, height: 6 }} />
              <Stack
                direction="row"
                sx={{
                  justifyContent: "space-between",
                  mt: 1
                }}>
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  Storage + ops
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    color: "#F59E0B",
                    fontWeight: 500
                  }}>
                  ${(costs.operations || 0).toFixed(4)} ops
                </Typography>
              </Stack>
            </Paper>
          </Grid>
        </Grid>

        {/* Actions Breakdown */}
        {byAction.length > 0 && (
          <Box sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="subtitle2" sx={{ mb: 2 }}>Operations by Type (Last 30 days)</Typography>
            <Stack direction="row" spacing={2} useFlexGap sx={{
              flexWrap: "wrap"
            }}>
              {byAction.map((action) => (
                <Chip
                  key={action.action}
                  label={`${action.action}: ${action.count} (${formatBytes(action.totalBytes)})`}
                  size="small"
                  sx={{ bgcolor: alpha('#F59E0B', 0.1) }}
                />
              ))}
            </Stack>
          </Box>
        )}
      </CardContent>
    </Card>
  );
};

// ==============================|| INTERNAL - USAGE PAGE ||============================== //

const InternalUsagePage = () => {
  const theme = useTheme();
  const { user, isLoading: userLoading } = useUser();

  // State
  const [startDate, setStartDate] = useState(dayjs().startOf('month'));
  const [endDate, setEndDate] = useState(dayjs());
  const [providerFilter, setProviderFilter] = useState('');
  const [organizationFilter, setOrganizationFilter] = useState('');

  // Check if current user is owner
  const isOwner = user?.isPlatformAdmin === true;
  const onOpen = { ...EACH_TIME, skip: !isOwner };

  // Organizations for the filter: the first 100, as before
  const organizations = useGetOwnerOrganizationsQuery({ limit: 100 }, onOpen).data?.organizations ?? [];

  // Each provider's usage, asked each time the page opens. A card shows its provider's answer, whatever
  // it says, as before; only no answer at all leaves it empty.
  const [neonData, neonLoading] = useServiceUsage('neon', onOpen);
  const [resendData, resendLoading] = useServiceUsage('resend', onOpen);
  const [mapsData, mapsLoading] = useServiceUsage('maps', onOpen);
  const [workosData, workosLoading] = useServiceUsage('workos', onOpen);
  const [stripeData, stripeLoading] = useServiceUsage('stripe', onOpen);
  const [r2Data, r2Loading] = useServiceUsage('r2', onOpen);
  const [geminiData, geminiLoading] = useServiceUsage('gemini', onOpen);

  // The counted records, asked when the page opens and each time the dates or filters change. A date that is
  // half typed is not one yet: the last whole question stays, with its answer on screen, until it is.
  const halfTyped = [startDate, endDate].some((date) => date && !date.isValid());
  const lastWhole = useRef(null);
  if (!halfTyped || !lastWhole.current) {
    lastWhole.current = {
      startDate: startDate?.isValid() ? startDate.toISOString() : undefined,
      endDate: endDate?.isValid() ? endDate.toISOString() : undefined,
      provider: providerFilter || undefined,
      organizationId: organizationFilter || undefined
    };
  }
  const statsAnswer = useGetUsageStatsQuery(lastWhole.current, onOpen);
  // The last answer stays while the next is asked for, as before
  const data = statsAnswer.data ?? null;
  const loading = statsAnswer.isFetching || statsAnswer.isUninitialized;
  const error = statsAnswer.error && !statsAnswer.isFetching ? refusalOf(statsAnswer.error, 'Failed to fetch usage data') : null;

  // Loading state
  if (userLoading) {
    return (
      <Page title="Provider Usage">
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
          <Typography>Loading...</Typography>
        </Box>
      </Page>
    );
  }

  // Not owner
  if (!isOwner) {
    return (
      <Page title="Provider Usage">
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
    <Page title="Provider Usage">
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
            <Typography variant="h4">Provider Usage</Typography>
            <Typography variant="body2" sx={{
              color: "text.secondary"
            }}>
              Track API usage and costs across all providers
            </Typography>
          </Box>
          <Chip icon={<CrownOutlined />} label="Owner Only" color="warning" variant="outlined" />
        </Stack>

        {/* Filters */}
        <Card sx={{ mb: 3 }}>
          <CardContent>
            <LocalizationProvider dateAdapter={AdapterDayjs}>
              <Grid container spacing={2} sx={{
                alignItems: "center"
              }}>
                <Grid
                  size={{
                    xs: 12,
                    sm: 6,
                    md: 3
                  }}>
                  <DatePicker
                    label="Start Date"
                    value={startDate}
                    onChange={setStartDate}
                    slotProps={{ textField: { fullWidth: true, size: 'small' } }}
                  />
                </Grid>
                <Grid
                  size={{
                    xs: 12,
                    sm: 6,
                    md: 3
                  }}>
                  <DatePicker
                    label="End Date"
                    value={endDate}
                    onChange={setEndDate}
                    slotProps={{ textField: { fullWidth: true, size: 'small' } }}
                  />
                </Grid>
                <Grid
                  size={{
                    xs: 12,
                    sm: 6,
                    md: 3
                  }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>Provider</InputLabel>
                    <Select
                      value={providerFilter}
                      label="Provider"
                      onChange={(e) => setProviderFilter(e.target.value)}
                    >
                      <MenuItem value="">All Providers</MenuItem>
                      <MenuItem value="gemini">Gemini AI</MenuItem>
                      <MenuItem value="resend">Resend Email</MenuItem>
                      <MenuItem value="r2">Cloudflare R2</MenuItem>
                      <MenuItem value="maps">Google Maps</MenuItem>
                      <MenuItem value="neon">Neon DB</MenuItem>
                      <MenuItem value="workos">WorkOS Auth</MenuItem>
                      <MenuItem value="stripe">Stripe Billing</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
                <Grid
                  size={{
                    xs: 12,
                    sm: 6,
                    md: 3
                  }}>
                  <FormControl fullWidth size="small">
                    <InputLabel>Organization</InputLabel>
                    <Select
                      value={organizationFilter}
                      label="Organization"
                      onChange={(e) => setOrganizationFilter(e.target.value)}
                    >
                      <MenuItem value="">All Organizations</MenuItem>
                      {organizations.map((org) => (
                        <MenuItem key={org.id} value={org.id}>
                          {org.title}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>
              </Grid>
            </LocalizationProvider>
          </CardContent>
        </Card>

        {/* Error State */}
        {error && (
          <Card sx={{ mb: 3, bgcolor: alpha(theme.palette.error.main, 0.1) }}>
            <CardContent>
              <Typography color="error">{error}</Typography>
            </CardContent>
          </Card>
        )}

        {/* KPI Cards */}
        <Grid container spacing={3} sx={{ mb: 3 }}>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <MetricCard
              title="Total API Calls"
              value={data?.summary?.totalCalls?.toLocaleString() || '0'}
              subtitle="In selected period"
              icon={<ApiOutlined style={{ fontSize: 24, color: theme.palette.primary.main }} />}
              color="primary"
              loading={loading}
            />
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <MetricCard
              title="Total Est. Cost"
              value={(() => {
                // Calculate proportional Neon cost when org filter is active
                let neonCost = neonData?.costs?.total || 0;
                if (organizationFilter && data?.globalTotals) {
                  const { totalCalls, selectedOrgCalls } = data.globalTotals;
                  if (totalCalls > 0) {
                    neonCost = neonCost * (selectedOrgCalls / totalCalls);
                  } else {
                    neonCost = 0;
                  }
                }
                return `$${((data?.summary?.totalCost || 0) + neonCost).toFixed(4)}`;
              })()}
              subtitle={
                (() => {
                  const costs = [];
                  // Get costs from byProvider
                  (data?.byProvider || []).forEach(p => {
                    if (p.cost > 0) {
                      const label = providerLabels[p.provider] || p.provider;
                      costs.push(`${label}: $${p.cost.toFixed(4)}`);
                    }
                  });
                  // Add Neon DB cost (proportional if filtered)
                  let neonCost = neonData?.costs?.total || 0;
                  if (organizationFilter && data?.globalTotals) {
                    const { totalCalls, selectedOrgCalls } = data.globalTotals;
                    if (totalCalls > 0) {
                      neonCost = neonCost * (selectedOrgCalls / totalCalls);
                    } else {
                      neonCost = 0;
                    }
                  }
                  if (neonCost > 0) {
                    costs.push(`Neon: $${neonCost.toFixed(4)}`);
                  }
                  return costs.length > 0 ? costs.join(' | ') : 'No costs yet';
                })()
              }
              icon={<DollarOutlined style={{ fontSize: 24, color: theme.palette.success.main }} />}
              color="success"
              loading={loading || neonLoading}
            />
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <MetricCard
              title="Gemini Tokens"
              value={(data?.summary?.totalTokens || 0).toLocaleString()}
              subtitle={`In: ${(data?.summary?.totalInputTokens || 0).toLocaleString()} / Out: ${(data?.summary?.totalOutputTokens || 0).toLocaleString()}`}
              icon={<FireOutlined style={{ fontSize: 24, color: providerColors.gemini }} />}
              color="secondary"
              loading={loading}
            />
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <MetricCard
              title="Top Provider"
              value={providerLabels[data?.summary?.topProvider] || '-'}
              subtitle="Most used service"
              icon={<ThunderboltOutlined style={{ fontSize: 24, color: theme.palette.warning.main }} />}
              color="warning"
              loading={loading}
            />
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6,
              md: 2.4
            }}>
            <MetricCard
              title="Top Organization"
              value={data?.summary?.topOrganization || '-'}
              subtitle="Highest usage"
              icon={<BankOutlined style={{ fontSize: 24, color: theme.palette.info.main }} />}
              color="info"
              loading={loading}
            />
          </Grid>
        </Grid>

        {/* Neon Database Usage - Show when no filter or "neon" filter selected */}
        {(!providerFilter || providerFilter === 'neon') && (
          <Box sx={{ mb: 3 }}>
            <NeonUsageCard
              data={neonData}
              loading={neonLoading}
              proportionalShare={(() => {
                // Calculate proportional share when org filter is active using global totals
                if (!organizationFilter) return 1;
                if (data?.globalTotals) {
                  const { totalCalls, selectedOrgCalls } = data.globalTotals;
                  if (totalCalls === 0) return 0;
                  return selectedOrgCalls / totalCalls;
                }
                return 0;
              })()}
              organizationName={(() => {
                if (!organizationFilter) return null;
                const org = organizations.find(o => o.id === organizationFilter);
                return org?.title || null;
              })()}
            />
          </Box>
        )}

        {/* Resend Email Service Usage - Show when no filter or "resend" filter selected */}
        {(!providerFilter || providerFilter === 'resend') && (
          <Box sx={{ mb: 3 }}>
            <ResendUsageCard
              data={resendData}
              loading={resendLoading}
              proportionalShare={(() => {
                // Calculate proportional share when org filter is active using global totals
                if (!organizationFilter) return 1;
                if (data?.globalTotals) {
                  const { totalCalls, selectedOrgCalls } = data.globalTotals;
                  if (totalCalls === 0) return 0;
                  return selectedOrgCalls / totalCalls;
                }
                return 0;
              })()}
              organizationName={(() => {
                if (!organizationFilter) return null;
                const org = organizations.find(o => o.id === organizationFilter);
                return org?.title || null;
              })()}
            />
          </Box>
        )}

        {/* Google Maps API Usage - Show when no filter or "maps" filter selected */}
        {(!providerFilter || providerFilter === 'maps') && (
          <Box sx={{ mb: 3 }}>
            <MapsUsageCard
              data={mapsData}
              loading={mapsLoading}
              proportionalShare={(() => {
                // Calculate proportional share when org filter is active using global totals
                if (!organizationFilter) return 1;
                if (data?.globalTotals) {
                  const { totalCalls, selectedOrgCalls } = data.globalTotals;
                  if (totalCalls === 0) return 0;
                  return selectedOrgCalls / totalCalls;
                }
                return 0;
              })()}
              organizationName={(() => {
                if (!organizationFilter) return null;
                const org = organizations.find(o => o.id === organizationFilter);
                return org?.title || null;
              })()}
            />
          </Box>
        )}

        {/* WorkOS Auth Usage - Show when no filter or "workos" filter selected */}
        {(!providerFilter || providerFilter === 'workos') && (
          <Box sx={{ mb: 3 }}>
            <WorkosUsageCard
              data={workosData}
              loading={workosLoading}
            />
          </Box>
        )}

        {/* Stripe Billing Analytics - Show when no filter or "stripe" filter selected */}
        {(!providerFilter || providerFilter === 'stripe') && (
          <Box sx={{ mb: 3 }}>
            <StripeUsageCard
              data={stripeData}
              loading={stripeLoading}
            />
          </Box>
        )}

        {/* Gemini AI Usage - Show when no filter or "gemini" filter selected */}
        {(!providerFilter || providerFilter === 'gemini') && (
          <Box sx={{ mb: 3 }}>
            <GeminiUsageCard
              data={geminiData}
              loading={geminiLoading}
            />
          </Box>
        )}

        {/* R2 Storage Usage - Show when no filter or "r2" filter selected */}
        {(!providerFilter || providerFilter === 'r2') && (
          <Box sx={{ mb: 3 }}>
            <R2UsageCard
              data={r2Data}
              loading={r2Loading}
            />
          </Box>
        )}

        {/* API Stats - Hide when service-specific filter is selected */}
        {providerFilter !== 'neon' && providerFilter !== 'resend' && providerFilter !== 'maps' && providerFilter !== 'workos' && providerFilter !== 'stripe' && providerFilter !== 'gemini' && providerFilter !== 'r2' && (
          <>
            {/* Charts Row */}
            <Grid container spacing={3} sx={{ mb: 3 }}>
              <Grid
                size={{
                  xs: 12,
                  md: 6
                }}>
                <CostByOrgChart
                  data={data?.topOrganizations || []}
                  totalCost={(() => {
                    // Calculate proportional Neon cost when org filter is active
                    let neonCostValue = neonData?.costs?.total || 0;
                    if (organizationFilter && data?.globalTotals) {
                      const { totalCalls, selectedOrgCalls } = data.globalTotals;
                      if (totalCalls > 0) {
                        neonCostValue = neonCostValue * (selectedOrgCalls / totalCalls);
                      } else {
                        neonCostValue = 0;
                      }
                    }
                    return (data?.summary?.totalCost || 0) + neonCostValue;
                  })()}
                  neonCost={neonData?.costs?.total || 0}
                  globalTotals={data?.globalTotals || null}
                  loading={loading || neonLoading}
                />
              </Grid>
              <Grid
                size={{
                  xs: 12,
                  md: 6
                }}>
                <ProviderBreakdown data={data?.byProvider || []} loading={loading} />
              </Grid>
            </Grid>

            {/* Organizations Table - Full Width */}
            <Box sx={{ mb: 3 }}>
              <OrganizationsTable
                data={data?.topOrganizations || []}
                neonCost={neonData?.costs?.total || 0}
                resendCost={resendData?.costs?.estimated || 0}
                mapsCost={mapsData?.metrics?.totalCost || 0}
                globalTotals={data?.globalTotals || null}
                loading={loading || neonLoading || resendLoading || mapsLoading}
              />
            </Box>

            {/* Users Table - Full Width */}
            <UsersTable data={data?.topUsers || []} loading={loading} />
          </>
        )}
      </Container>
    </Page>
  );
};

InternalUsagePage.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export default InternalUsagePage;
