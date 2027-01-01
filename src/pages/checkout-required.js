import { useState, useEffect, useRef } from 'react';

// material-ui
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Container,
  Typography
} from '@mui/material';

// icons
import { CreditCardOutlined } from '@ant-design/icons';

// project import
import Layout from 'layout';
import useUser from 'hooks/useUser';
import axios from 'utils/axios';
import { UNFINISHED, billingTabAddress, checkoutNoticeText, rememberedCheckoutNotice } from 'utils/checkoutNotice';

const CheckoutRequiredPage = () => {
  const { user } = useUser();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(null); // A payment from this visit that is not confirmed yet
  const [subscribed, setSubscribed] = useState(''); // The server's answer when Stripe already has a subscription
  const hasAttempted = useRef(false);

  const planId = user?.subscription?.planId || 'essential';
  const planName = user?.subscription?.planName || 'Essential';
  const hasTrial = planId === 'professional';

  const redirectToCheckout = async () => {
    setLoading(true);
    setError('');

    try {
      const response = await axios.post('/api/subscriptions/checkout', {
        planId,
        interval: 'monthly'
      });

      if (response.data?.url) {
        window.location.href = response.data.url;
      } else {
        setError('Failed to create checkout session. Please try again.');
        setLoading(false);
      }
    } catch (err) {
      console.error('Checkout error:', err);
      if (err.code === 'SUBSCRIPTION_LIVE') {
        // Already paid at Stripe: lead to the billing tab, where the sync finishes it
        setSubscribed(err.error);
        setUnconfirmed(UNFINISHED);
      } else {
        setError(err.error || err.message || 'Failed to create checkout session.');
      }
      setLoading(false);
    }
  };

  // Auto-redirect to Stripe checkout on mount
  useEffect(() => {
    if (!user || hasAttempted.current) return;
    hasAttempted.current = true;

    // Someone who may have just paid decides for themselves; nobody is sent to pay a second time
    const kind = rememberedCheckoutNotice(user.organizationId);
    if (kind) {
      setUnconfirmed(kind);
      setLoading(false);
      return;
    }
    redirectToCheckout();
  }, [user]);

  const handleLogout = () => {
    window.location.href = '/api/auth/logout';
  };

  // Show loading spinner while redirecting to Stripe
  if (loading && !error) {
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
              <CircularProgress sx={{ mb: 3 }} />
              <Typography variant="h5" sx={{ fontWeight: 600 }}>
                Redirecting to payment...
              </Typography>
            </CardContent>
          </Card>
        </Container>
      </Box>
    );
  }

  // Show error fallback with retry button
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
                background: 'linear-gradient(135deg, #1976d2 0%, #42a5f5 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                mx: 'auto',
                mb: 3
              }}
            >
              <CreditCardOutlined style={{ fontSize: 36, color: 'white' }} />
            </Box>

            <Typography variant="h4" sx={{ fontWeight: 700, mb: 1 }}>
              Complete Your Setup
            </Typography>

            <Typography
              variant="body1"
              sx={{
                color: "text.secondary",
                mb: 1
              }}>
              You selected the <strong>{planName}</strong> plan.
            </Typography>

            {!unconfirmed && (
              <Typography
                variant="body2"
                sx={{
                  color: "text.secondary",
                  mb: 4
                }}>
                {hasTrial
                  ? "To activate your 14-day free trial, please add your payment details. You won\u2019t be charged until the trial ends."
                  : 'Please add your payment details to activate your subscription.'}
              </Typography>
            )}

            {unconfirmed && (
              <Alert severity="warning" sx={{ mb: 2, textAlign: 'left' }}>
                {subscribed || `${checkoutNoticeText(unconfirmed)} The button is on your billing page.`}
                <Button
                  variant="contained"
                  fullWidth
                  sx={{ mt: 2 }}
                  onClick={() => {
                    window.location.href = billingTabAddress(unconfirmed);
                  }}
                >
                  Go to my billing page
                </Button>
              </Alert>
            )}

            {error && (
              <Typography variant="body2" color="error" sx={{ mb: 2 }}>
                {error}
              </Typography>
            )}

            {!subscribed && (
              <Button
                variant={unconfirmed ? 'outlined' : 'contained'}
                size="large"
                fullWidth
                onClick={redirectToCheckout}
                disabled={loading}
                sx={{
                  py: 1.5,
                  mb: 2,
                  fontSize: '1rem',
                  ...(!unconfirmed && { backgroundColor: '#1976d2', '&:hover': { backgroundColor: '#1565c0' } })
                }}
              >
                {loading ? (
                  <CircularProgress size={24} color="inherit" />
                ) : unconfirmed ? (
                  'I have not paid yet: continue to payment'
                ) : (
                  'Continue to Payment'
                )}
              </Button>
            )}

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

CheckoutRequiredPage.getLayout = function getLayout(page) {
  return <Layout variant="landing">{page}</Layout>;
};

export default CheckoutRequiredPage;
