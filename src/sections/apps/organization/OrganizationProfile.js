import PropTypes from 'prop-types';
import React from 'react';

// material-ui
import { useTheme } from '@mui/material/styles';
import { Box, Chip, CircularProgress, Divider, Grid, Skeleton, Stack, Typography } from '@mui/material';

// project import
import useUser from 'hooks/useUser';
import MainCard from 'components/MainCard';
import { useGetOrganizationQuery, useGetSubscriptionQuery, useWaitingSinceOpen } from 'store/api/organizationApi';

// assets
import { BankOutlined, CrownOutlined, StarOutlined, RocketOutlined } from '@ant-design/icons';

const NO_STATISTICS = { projects: 0, instructors: 0, participants: 0 };

// ==============================|| ORGANIZATION PROFILE ||============================== //

const OrganizationProfile = ({ focusInput }) => {
  const theme = useTheme();
  const { user } = useUser();

  // The organisation and its subscription come from the shared cache (store/api/organizationApi.js): a change
  // on the General or Billing tab shows here at once. Asked again each time the page opens, as before
  const onOpen = { refetchOnMountOrArgChange: true };
  const organizationAnswer = useGetOrganizationQuery(undefined, onOpen);
  const subscriptionAnswer = useGetSubscriptionQuery(undefined, onOpen);
  const organization = organizationAnswer.currentData?.organization ?? null;
  const logoUrl = organization?.logo_url ?? null;
  const statistics = organizationAnswer.currentData?.statistics ?? NO_STATISTICS;
  // Non-admin users get a 403 for the subscription, which is expected: no plan is shown then
  const subscription = subscriptionAnswer.currentData?.subscription ?? null;
  const isLoading = useWaitingSinceOpen(organizationAnswer, subscriptionAnswer);

  // Loading skeleton UI
  if (isLoading) {
    return (
      <MainCard>
        <Grid container spacing={3} sx={{
          alignItems: "center"
        }}>
          <Grid
            size={{
              xs: 12,
              md: 6
            }}>
            <Stack direction="row" spacing={3} sx={{
              alignItems: "center"
            }}>
              <Skeleton variant="rounded" width={100} height={100} />
              <Stack spacing={0.5} sx={{ flex: 1 }}>
                <Skeleton variant="text" width={200} height={32} />
                <Skeleton variant="text" width={150} height={24} />
                <Skeleton variant="text" width={300} height={20} />
              </Stack>
            </Stack>
          </Grid>
          <Grid
            size={{
              xs: 12,
              md: 6
            }}>
            <Stack
              direction="row"
              sx={{
                justifyContent: "space-around",
                alignItems: "center"
              }}>
              <Stack spacing={0.5} sx={{
                alignItems: "center"
              }}>
                <Skeleton variant="text" width={40} height={32} />
                <Skeleton variant="text" width={60} height={20} />
              </Stack>
              <Divider orientation="vertical" flexItem />
              <Stack spacing={0.5} sx={{
                alignItems: "center"
              }}>
                <Skeleton variant="text" width={40} height={32} />
                <Skeleton variant="text" width={70} height={20} />
              </Stack>
              <Divider orientation="vertical" flexItem />
              <Stack spacing={0.5} sx={{
                alignItems: "center"
              }}>
                <Skeleton variant="text" width={40} height={32} />
                <Skeleton variant="text" width={80} height={20} />
              </Stack>
            </Stack>
          </Grid>
        </Grid>
      </MainCard>
    );
  }

  const getPlanIcon = (planId) => {
    switch (planId) {
      case 'enterprise':
        return <CrownOutlined />;
      case 'professional':
        return <StarOutlined />;
      case 'essential':
      default:
        return <RocketOutlined />;
    }
  };

  const getPlanColor = (planId) => {
    switch (planId) {
      case 'enterprise':
        return 'success';
      case 'professional':
        return 'primary';
      case 'essential':
      default:
        return 'default';
    }
  };

  return (
    <MainCard>
      <Grid container spacing={3} sx={{
        alignItems: "center"
      }}>
        {/* Organization Icon and Info */}
        <Grid
          size={{
            xs: 12,
            md: 6
          }}>
          <Stack direction="row" spacing={3} sx={{
            alignItems: "center"
          }}>
            <Box
              sx={{
                width: 100,
                height: 100,
                borderRadius: 2,
                bgcolor: logoUrl ? 'transparent' : theme.palette.primary.main,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'white',
                border: logoUrl ? `1px solid ${theme.palette.divider}` : 'none',
                overflow: 'hidden'
              }}
            >
              {logoUrl ? (
                <img 
                  src={logoUrl} 
                  alt="Organization Logo" 
                  style={{ 
                    width: '100%', 
                    height: '100%', 
                    objectFit: 'contain' 
                  }} 
                />
              ) : (
                <BankOutlined style={{ fontSize: '2.5rem' }} />
              )}
            </Box>
            <Stack spacing={0.5}>
              <Typography variant="h5">{organization?.title || user?.organizationName || 'My Organization'}</Typography>
              <Typography color="secondary">
                {organization?.sub_organizations && Array.isArray(organization.sub_organizations) && organization.sub_organizations.length > 0
                  ? organization.sub_organizations[0].title
                  : user?.subOrganizationName || ''}
              </Typography>
              <Typography variant="body2" color="textSecondary" sx={{ maxWidth: 350 }}>
                Sub-organization for managing training programs and educational content delivery.
              </Typography>
            </Stack>
          </Stack>
        </Grid>

        {/* Statistics */}
        <Grid
          size={{
            xs: 12,
            md: 6
          }}>
          <Stack
            direction="row"
            sx={{
              justifyContent: "space-around",
              alignItems: "center"
            }}>
            <Stack spacing={0.5} sx={{
              alignItems: "center"
            }}>
              <Typography variant="h5">{statistics.projects}</Typography>
              <Typography color="secondary">Projects</Typography>
            </Stack>
            <Divider orientation="vertical" flexItem />
            <Stack spacing={0.5} sx={{
              alignItems: "center"
            }}>
              <Typography variant="h5">{statistics.instructors}</Typography>
              <Typography color="secondary">Instructors</Typography>
            </Stack>
            <Divider orientation="vertical" flexItem />
            <Stack spacing={0.5} sx={{
              alignItems: "center"
            }}>
              <Typography variant="h5">{statistics.participants}</Typography>
              <Typography color="secondary">Participants</Typography>
            </Stack>
            {subscription && (
              <>
                <Divider orientation="vertical" flexItem />
                <Stack spacing={0.5} sx={{
                  alignItems: "center"
                }}>
                  <Chip
                    icon={getPlanIcon(subscription.planId)}
                    label={subscription.plan?.name || subscription.planId}
                    color={getPlanColor(subscription.planId)}
                    size="small"
                  />
                  <Typography color="secondary">Plan</Typography>
                </Stack>
              </>
            )}
          </Stack>
        </Grid>
      </Grid>
    </MainCard>
  );
};

OrganizationProfile.propTypes = {
  focusInput: PropTypes.func
};

export default OrganizationProfile;