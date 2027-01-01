import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';

// material-ui
import {
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Container,
  Divider,
  List,
  ListItemButton,
  ListItemText,
  Typography
} from '@mui/material';

// icons
import { StopOutlined } from '@ant-design/icons';

// project import
import Layout from 'layout';
import useUser from 'hooks/useUser';
import TryAgainScreen from 'components/TryAgainScreen';
import { useParentOrganizations, useSwitchParentOrganizationMutation } from 'store/api/switchApi';
import { lockedPage } from 'utils/billingGates';
import { tellOtherTabs } from 'store/sessionWatch';
import { SUPPORT_EMAIL } from 'lib/constants';

const SubscriptionInactivePage = () => {
  const { user, unanswered, isLoading, isAuthenticated } = useUser();
  const router = useRouter();

  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState('');

  // Redirect away if subscription is actually active
  useEffect(() => {
    if (!user) return;
    const activeStatuses = ['active', 'trialing'];
    if (user.subscription?.ownerBypass || activeStatuses.includes(user.subscription?.status)) {
      router.push('/');
    }
  }, [user, router]);

  const handleLogout = () => {
    window.location.href = '/api/auth/logout';
  };

  // Somebody who also belongs to another organization can go on working there
  const organizationId = user?.organizationId;
  const { organizations } = useParentOrganizations({ open: Boolean(organizationId) });
  const otherOrganizations = organizations.filter(({ id }) => id !== organizationId);
  const [switchParentOrganization] = useSwitchParentOrganizationMutation();

  // Nobody is signed in (a real 401 or 403): on to the sign-in, as on every other page, instead of turning for ever
  const signedOut = !user && !unanswered && !isLoading && !isAuthenticated;
  useEffect(() => {
    if (signedOut) router.replace('/projects');
  }, [signedOut, router]);

  const handleSwitchOrganization = async (id) => {
    setSwitching(true);
    setSwitchError('');
    try {
      const data = await switchParentOrganization(id).unwrap();
      if (data.success) {
        // A full load, so that nothing of the previous organization stays; other open tabs check who they show
        tellOtherTabs();
        window.location.href = '/projects';
        return;
      }
    } catch (error) {
      console.error('Error switching organization:', error);
    }
    setSwitchError('We could not switch to that organization. Please try again.');
    setSwitching(false);
  };

  // No answer about who is signed in: say so and offer to try again, instead of turning for ever
  if (!user && unanswered) return <TryAgainScreen />;

  // Show loading while user data loads
  if (!user) {
    return (
      <Box
        sx={{
          minHeight: '100vh',
          background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <CircularProgress />
      </Box>
    );
  }

  const { title, message, canPay } = lockedPage(user);

  return (
    <Box
      sx={{
        minHeight: '100vh',
        background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        p: 3
      }}
    >
      <Container maxWidth="sm">
        <Card sx={{ borderRadius: 3, boxShadow: '0 8px 32px rgba(0,0,0,0.2)' }}>
          <CardContent sx={{ p: { xs: 3, md: 5 }, textAlign: 'center' }}>
            <Box
              sx={{
                width: 80,
                height: 80,
                borderRadius: '50%',
                background: 'linear-gradient(135deg, #d32f2f 0%, #f44336 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                mx: 'auto',
                mb: 3
              }}
            >
              <StopOutlined style={{ fontSize: 36, color: 'white' }} />
            </Box>

            <Typography variant="h4" sx={{ fontWeight: 700, mb: 1 }}>
              {title}
            </Typography>

            <Typography
              variant="body1"
              sx={{
                color: "text.secondary",
                mb: 3
              }}>
              {message}
            </Typography>

            {canPay && (
              <Button
                variant="contained"
                size="large"
                fullWidth
                href="/checkout-required"
                sx={{ py: 1.5, mb: 3, fontSize: '1rem', backgroundColor: '#1976d2', '&:hover': { backgroundColor: '#1565c0' } }}
              >
                Continue to payment
              </Button>
            )}

            {otherOrganizations.length > 0 && (
              <Box sx={{ mb: 3, textAlign: 'left' }}>
                <Divider sx={{ mb: 2 }} />
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>
                  Or switch to another organization:
                </Typography>
                <List sx={{ maxHeight: 240, overflowY: 'auto' }}>
                  {otherOrganizations.map((organization) => (
                    <ListItemButton
                      key={organization.id}
                      onClick={() => handleSwitchOrganization(organization.id)}
                      disabled={switching}
                    >
                      <ListItemText primary={organization.title} />
                    </ListItemButton>
                  ))}
                </List>
                {switchError && (
                  <Typography variant="body2" color="error" role="alert">
                    {switchError}
                  </Typography>
                )}
                <Divider sx={{ mt: 1 }} />
              </Box>
            )}

            <Typography variant="body2" sx={{
              color: "text.secondary"
            }}>
              Need help? Contact support:
            </Typography>

            <Typography
              variant="body1"
              component="a"
              href={`mailto:${SUPPORT_EMAIL}`}
              sx={{ display: 'block', mb: 4, color: '#1976d2', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
            >
              {SUPPORT_EMAIL}
            </Typography>

            <Button
              variant="text"
              size="small"
              onClick={handleLogout}
              sx={{ color: 'text.secondary' }}
            >
              Log out
            </Button>
          </CardContent>
        </Card>
      </Container>
    </Box>
  );
};

SubscriptionInactivePage.getLayout = function getLayout(page) {
  return <Layout variant="landing">{page}</Layout>;
};

export default SubscriptionInactivePage;
