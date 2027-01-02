import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/router';

// material-ui
import { useTheme } from '@mui/material/styles';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Collapse,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Divider,
  Grid,
  IconButton,
  LinearProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
  Alert
} from '@mui/material';

// assets
import {
  CalendarOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CreditCardOutlined,
  CrownOutlined,
  DownloadOutlined,
  DownOutlined,
  ExclamationCircleOutlined,
  FileTextOutlined,
  ReloadOutlined,
  RightOutlined,
  RocketOutlined,
  StarOutlined
} from '@ant-design/icons';

// subscription components
import { BillingPortalButton } from '../../../components/subscription';
import useUser from 'hooks/useUser';
import {
  useGetSubscriptionQuery,
  useGetPlansQuery,
  useGetPaymentMethodQuery,
  useGetInvoicesQuery,
  useSyncSubscriptionMutation,
  useCancelSubscriptionMutation,
  useReactivateSubscriptionMutation,
  useChangePlanMutation,
  useStartCheckoutMutation,
  useOpenBillingPortalMutation,
  refusalOf,
  subscriptionShown
} from 'store/api/organizationApi';
import { UNCHECKED, UNFINISHED, checkoutNoticeText, rememberCheckoutNotice } from 'utils/checkoutNotice';

const NO_PLANS = [];
const NO_INVOICES = [];

// ==============================|| SUBSCRIPTION CARD ||============================== //

const SubscriptionCard = () => {
  const theme = useTheme();
  const router = useRouter();
  // The subscription, plans, payment method and invoices come from the shared cache (store/api/organizationApi.js):
  // the card on top of the page and the Usage tab show the same answer. Asked again each time this tab opens, as before
  const onOpen = { refetchOnMountOrArgChange: true };
  const subscriptionAnswer = useGetSubscriptionQuery(undefined, onOpen);
  const { currentData: plans = NO_PLANS, refetch: refetchPlans } = useGetPlansQuery(undefined, onOpen);
  const { currentData: paymentMethod = null, isFetching: paymentMethodLoading } = useGetPaymentMethodQuery(undefined, onOpen);
  const { currentData: invoices = NO_INVOICES, isFetching: invoicesLoading } = useGetInvoicesQuery(undefined, onOpen);
  const [syncNow] = useSyncSubscriptionMutation();
  const [cancelNow] = useCancelSubscriptionMutation();
  const [reactivateNow] = useReactivateSubscriptionMutation();
  const [changePlanNow] = useChangePlanMutation();
  const [startCheckout] = useStartCheckoutMutation();
  const [openBillingPortal] = useOpenBillingPortalMutation();
  const [plansDialogOpen, setPlansDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const { user } = useUser();
  const [checkoutNotice, setCheckoutNotice] = useState(null); // Back from checkout, not checked or not set up here yet
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [invoicesOpen, setInvoicesOpen] = useState(false);

  // Plans are offered only when the answer says there is no subscription: never while it is unknown
  const shown = subscriptionShown(subscriptionAnswer);
  const subscription = shown.subscription ?? null;
  const loading = syncing || shown.state === 'asking';
  const error = shown.refusal ?? null;

  useEffect(() => {
    // Check if returning from Stripe checkout
    const urlParams = new URLSearchParams(window.location.search);
    const checkoutStatus = urlParams.get('checkout');

    // The payment could not be checked, or not set up yet: say so. Opening this tab never
    // syncs by itself; the person starts it with the button.
    if (checkoutStatus === UNCHECKED || checkoutStatus === UNFINISHED) {
      setCheckoutNotice(checkoutStatus);
      rememberCheckoutNotice(checkoutStatus, user?.organizationId);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  // Returns whether the subscription is now set up here. What shows afterwards is what the server answers:
  // the sync names the subscription, the payment method and the invoices, and the signed-in person
  const syncSubscription = async (showAlert = false) => {
    let synced = false;
    try {
      setSyncing(true);

      // Sync from Stripe
      const answer = await syncNow().unwrap();

      if (answer.success) {
        synced = true;
        setCheckoutNotice(null);
        rememberCheckoutNotice(null, user?.organizationId);
        if (showAlert) {
          const note = answer.message ? `\n${answer.message}` : '';
          alert(`Synced successfully! Current plan: ${answer.subscription?.plan?.name || 'Unknown'}${note}`);
        }
      } else if (showAlert) {
        alert(answer.message || 'Sync completed');
      }
    } catch (err) {
      console.error('Error syncing subscription:', err);
      if (showAlert) {
        alert('Failed to sync subscription');
      }
    } finally {
      setSyncing(false);
    }
    return synced;
  };

  const finishCheckout = async () => {
    if (!(await syncSubscription())) {
      setCheckoutNotice(UNFINISHED);
    }
  };

  const handleDownloadInvoice = (invoicePdfUrl) => {
    if (invoicePdfUrl) {
      window.open(invoicePdfUrl, '_blank');
    }
  };

  const getInvoiceStatusColor = (status) => {
    switch (status) {
      case 'paid':
        return 'success';
      case 'open':
        return 'warning';
      case 'draft':
        return 'default';
      case 'void':
      case 'uncollectible':
        return 'error';
      default:
        return 'default';
    }
  };

  const handleManagePaymentMethod = async () => {
    try {
      const answer = await openBillingPortal().unwrap();
      if (answer.url) {
        window.location.href = answer.url;
      }
    } catch (err) {
      console.error('Error opening billing portal:', err);
      alert(refusalOf(err, 'Failed to open billing portal'));
    }
  };

  const getCardBrandIcon = (brand) => {
    // Return brand name for display (can be extended with actual icons)
    const brandNames = {
      visa: 'Visa',
      mastercard: 'Mastercard',
      amex: 'American Express',
      discover: 'Discover',
      diners: 'Diners Club',
      jcb: 'JCB',
      unionpay: 'UnionPay'
    };
    return brandNames[brand?.toLowerCase()] || brand || 'Card';
  };

  const handleViewPlans = async () => {
    await refetchPlans();
    setPlansDialogOpen(true);
  };

  const handleCancelSubscription = async () => {
    try {
      setCancelling(true);
      // The cancel names the subscription: what shows next is what the server has stored
      const answer = await cancelNow().unwrap();
      if (answer.success) {
        setCancelDialogOpen(false);
      }
    } catch (err) {
      console.error('Error cancelling subscription:', err);
      alert(refusalOf(err, 'Failed to cancel subscription'));
      // Show what is really the case now: the subscription is asked for again after a refusal too
      setCancelDialogOpen(false);
    } finally {
      setCancelling(false);
    }
  };

  const handleReactivateSubscription = async () => {
    try {
      // What shows next is what the server has stored, also after a refusal
      await reactivateNow().unwrap();
    } catch (err) {
      console.error('Error reactivating subscription:', err);
      alert(refusalOf(err, 'Failed to reactivate subscription'));
    }
  };

  const handleUpgrade = async (planId, interval = 'monthly') => {
    try {
      // If user already has a subscription, use change-plan endpoint
      if (subscription) {
        const answer = await changePlanNow({ planId, interval }).unwrap();
        if (answer.success) {
          // The change names the subscription, payment method and invoices: every part of the page shows the new plan
          setPlansDialogOpen(false);
          alert(answer.message || 'Plan changed successfully!');
        }
      } else {
        // Use Stripe Checkout for new subscriptions
        const answer = await startCheckout({ planId, interval }).unwrap();

        if (answer.url) {
          // Redirect to Stripe Checkout
          window.location.href = answer.url;
        }
      }
    } catch (err) {
      console.error('Error changing plan:', err);

      // If subscription is canceled in Stripe, fall back to checkout for a new subscription
      if (err.data?.action === 'use_checkout') {
        try {
          const checkout = await startCheckout({ planId, interval }).unwrap();
          if (checkout?.url) {
            window.location.href = checkout.url;
            return;
          }
        } catch (checkoutErr) {
          console.error('Error creating checkout session:', checkoutErr);
          if (checkoutErr.data?.code === 'SUBSCRIPTION_LIVE') setCheckoutNotice(UNFINISHED);
          alert(refusalOf(checkoutErr, 'Failed to create checkout session'));
          return;
        }
      }

      // If sync is recommended, trigger sync automatically
      if (err.data?.action === 'sync_recommended') {
        const shouldSync = window.confirm(
          `${err.data?.message}\n\nWould you like to sync now?`
        );
        if (shouldSync) {
          setPlansDialogOpen(false);
          await syncSubscription(true);
          return;
        }
      }

      // If payment method needs update, redirect to billing portal
      if (err.data?.action === 'update_payment') {
        try {
          const portal = await openBillingPortal().unwrap();
          if (portal.url) {
            window.location.href = portal.url;
            return;
          }
        } catch (portalErr) {
          console.error('Error opening billing portal:', portalErr);
          if (portalErr.status === 409) {
            alert(portalErr.data?.message);
            return;
          }
        }
      }

      // Already paid at Stripe: show the sync button, also when no plan is stored here
      if (err.data?.code === 'SUBSCRIPTION_LIVE') setCheckoutNotice(UNFINISHED);

      console.error('Plan change error details:', err.data);
      alert(refusalOf(err, 'Failed to change plan'));
    }
  };

  const getPlanIcon = (planId) => {
    switch (planId) {
      case 'essential':
        return <RocketOutlined style={{ fontSize: '1.5rem' }} />;
      case 'professional':
        return <StarOutlined style={{ fontSize: '1.5rem' }} />;
      case 'enterprise':
        return <CrownOutlined style={{ fontSize: '1.5rem' }} />;
      default:
        return <RocketOutlined style={{ fontSize: '1.5rem' }} />;
    }
  };

  const getPlanColor = (planId) => {
    switch (planId) {
      case 'essential':
        return 'info';
      case 'professional':
        return 'primary';
      case 'enterprise':
        return 'success';
      default:
        return 'default';
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent>
          <Stack spacing={2}>
            <Typography variant="h5">Subscription Plan</Typography>
            <LinearProgress />
          </Stack>
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <CardContent>
          <Alert severity="error">{error}</Alert>
        </CardContent>
      </Card>
    );
  }

  const checkoutWarning = checkoutNotice && (
    <Alert
      severity="warning"
      action={
        <Button color="inherit" size="small" onClick={finishCheckout} disabled={syncing}>
          Sync from Stripe
        </Button>
      }
    >
      {checkoutNoticeText(checkoutNotice)}
    </Alert>
  );

  if (!subscription) {
    return (
      <Card>
        <CardContent>
          <Stack spacing={3}>
            <Stack
              direction="row"
              sx={{
                justifyContent: "space-between",
                alignItems: "center"
              }}>
              <Typography variant="h5">Subscription Plan</Typography>
              <Chip label="NO PLAN" color="default" size="small" />
            </Stack>

            <Divider />

            {checkoutWarning || (
              <Alert severity="info" sx={{ mb: 2 }}>
                Choose a subscription plan to unlock all features
              </Alert>
            )}

            <Grid container spacing={2}>
              {plans.length > 0 ? (
                plans.map((plan) => (
                  <Grid
                    key={plan.planId}
                    size={{
                      xs: 12,
                      md: 4
                    }}>
                    <Card
                      variant="outlined"
                      sx={{
                        height: '100%',
                        border: plan.highlightText ? `2px solid ${theme.palette.primary.main}` : undefined
                      }}
                    >
                      <CardContent>
                        <Stack
                          spacing={2}
                          sx={{
                            alignItems: "center",
                            textAlign: "center"
                          }}>
                          {plan.highlightText && (
                            <Chip label={plan.highlightText} color="primary" size="small" sx={{ mb: -1 }} />
                          )}
                          <Box
                            sx={{
                              width: 50,
                              height: 50,
                              borderRadius: 2,
                              bgcolor: theme.palette[getPlanColor(plan.planId)]?.lighter || theme.palette.primary.lighter,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: theme.palette[getPlanColor(plan.planId)]?.main || theme.palette.primary.main
                            }}
                          >
                            {getPlanIcon(plan.planId)}
                          </Box>
                          <Typography variant="h5">{plan.name}</Typography>
                          <Typography variant="body2" color="textSecondary">
                            {plan.description}
                          </Typography>
                          <Typography variant="h4">
                            ${plan.price}
                            <Typography component="span" variant="body2" color="textSecondary">
                              /{plan.billingInterval === 'monthly' ? 'mo' : 'yr'}
                            </Typography>
                          </Typography>
                          <Button
                            variant={plan.highlightText ? 'contained' : 'outlined'}
                            fullWidth
                            onClick={() => plan.planId === 'enterprise' ? router.push('/enterprise') : handleUpgrade(plan.planId, plan.billingInterval)}
                          >
                            {plan.planId === 'enterprise' ? 'Contact Sales' : 'Subscribe'}
                          </Button>
                        </Stack>
                      </CardContent>
                    </Card>
                  </Grid>
                ))
              ) : (
                <Grid size={12}>
                  <LinearProgress />
                </Grid>
              )}
            </Grid>
          </Stack>
        </CardContent>
      </Card>
    );
  }

  const statusColor = subscription.status === 'active' ? 'success' : 'warning';
  const daysRemaining = Math.ceil(
    (new Date(subscription.currentPeriodEnd) - new Date()) / (1000 * 60 * 60 * 24)
  );

  const formatLimit = (val) => (val === -1 ? 'Unlimited' : val);

  return (
    <>
      <Stack spacing={2}>
        {checkoutWarning}

        {/* Cancellation warning */}
        {subscription.cancelAtPeriodEnd && (
          <Alert
            severity="warning"
            icon={<ExclamationCircleOutlined />}
            action={
              <Button color="inherit" size="small" onClick={handleReactivateSubscription}>
                Reactivate
              </Button>
            }
          >
            Cancels on {new Date(subscription.cancelAt || subscription.currentPeriodEnd).toLocaleDateString()} — you'll lose access after this date.
          </Alert>
        )}

        {/* Plan Summary Card — compact single card */}
        <Card>
          <CardContent sx={{ py: 2, '&:last-child': { pb: 2 } }}>
            <Stack spacing={2}>
              {/* Plan header row */}
              <Stack direction="row" spacing={2} sx={{
                alignItems: "center"
              }}>
                <Box
                  sx={{
                    width: 42,
                    height: 42,
                    borderRadius: 1.5,
                    bgcolor: theme.palette[getPlanColor(subscription.planId)]?.lighter || theme.palette.primary.lighter,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: theme.palette[getPlanColor(subscription.planId)]?.main || theme.palette.primary.main,
                    flexShrink: 0
                  }}
                >
                  {getPlanIcon(subscription.planId)}
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={1} sx={{
                    alignItems: "center"
                  }}>
                    <Typography variant="h5" noWrap>{subscription.plan.name}</Typography>
                    <Chip label={subscription.status.toUpperCase()} color={statusColor} size="small" />
                  </Stack>
                  <Typography variant="body2" color="textSecondary">
                    {subscription.planId !== 'enterprise' ? (
                      <>
                        <strong>${subscription.plan.price}</strong>/{subscription.plan.billingInterval}
                        {' · '}
                      </>
                    ) : (
                      <>Custom pricing · </>
                    )}
                    Renews {new Date(subscription.currentPeriodEnd).toLocaleDateString()}
                    {' · '}{daysRemaining}d remaining
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                  {subscription.planId !== 'enterprise' && (
                    <Button size="small" variant="contained" onClick={handleViewPlans} startIcon={<CrownOutlined />}>
                      Upgrade
                    </Button>
                  )}
                  <BillingPortalButton size="small" variant="outlined" onError={(refusal) => alert(refusal.message)}>
                    Manage Billing
                  </BillingPortalButton>
                </Stack>
              </Stack>

              {/* Collapsible plan details */}
              <Box>
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => setDetailsOpen(!detailsOpen)}
                  startIcon={detailsOpen ? <DownOutlined style={{ fontSize: '0.75rem' }} /> : <RightOutlined style={{ fontSize: '0.75rem' }} />}
                  sx={{ color: 'text.secondary', textTransform: 'none', px: 0, '&:hover': { bgcolor: 'transparent' } }}
                >
                  Plan details & limits
                </Button>
                <Collapse in={detailsOpen}>
                  <Stack spacing={2} sx={{ pt: 1 }}>
                    {/* Resource limits — inline chips */}
                    <Stack direction="row" spacing={1} useFlexGap sx={{
                      flexWrap: "wrap"
                    }}>
                      <Chip size="small" variant="outlined" label={`Projects: ${formatLimit(subscription.plan.resourceLimits.maxProjects)}`} />
                      <Chip size="small" variant="outlined" label={`Participants: ${formatLimit(subscription.plan.resourceLimits.maxParticipants)}`} />
                      <Chip size="small" variant="outlined" label={`Sub-Orgs: ${formatLimit(subscription.plan.resourceLimits.maxSubOrganizations)}`} />
                    </Stack>

                    {/* Features grid */}
                    <Grid container spacing={0.5}>
                      {subscription.plan.features.map((feature, index) => (
                        <Grid
                          key={index}
                          size={{
                            xs: 12,
                            sm: 6
                          }}>
                          <Stack direction="row" spacing={0.75} sx={{
                            alignItems: "center"
                          }}>
                            <CheckCircleOutlined style={{ color: theme.palette.success.main, fontSize: '0.85rem' }} />
                            <Typography variant="caption">
                              {feature.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                            </Typography>
                          </Stack>
                        </Grid>
                      ))}
                    </Grid>
                  </Stack>
                </Collapse>
              </Box>
            </Stack>
          </CardContent>
        </Card>

        {/* Payment & Billing — compact combined row */}
        <Card>
          <CardContent sx={{ py: 2, '&:last-child': { pb: 2 } }}>
            <Stack spacing={2}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} divider={<Divider orientation="vertical" flexItem />}>
                {/* Payment method */}
                <Stack
                  direction="row"
                  spacing={1.5}
                  sx={{
                    alignItems: "center",
                    flex: 1,
                    minWidth: 0
                  }}>
                  <CreditCardOutlined style={{ fontSize: '1.25rem', color: theme.palette.text.secondary, flexShrink: 0 }} />
                  {paymentMethodLoading ? (
                    <LinearProgress sx={{ flex: 1 }} />
                  ) : paymentMethod ? (
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" noWrap>
                        {getCardBrandIcon(paymentMethod.brand)} ····{paymentMethod.last4}
                        <Typography component="span" variant="caption" color="textSecondary" sx={{ ml: 1 }}>
                          exp {paymentMethod.expMonth}/{paymentMethod.expYear}
                        </Typography>
                      </Typography>
                    </Box>
                  ) : (
                    <Typography variant="body2" sx={{
                      color: "warning.main"
                    }}>No payment method</Typography>
                  )}
                  <Button size="small" variant="text" onClick={handleManagePaymentMethod} sx={{ flexShrink: 0 }}>
                    {paymentMethod ? 'Update' : 'Add'}
                  </Button>
                </Stack>

                {/* Billing info */}
                <Stack
                  direction="row"
                  spacing={1.5}
                  sx={{
                    alignItems: "center",
                    flex: 1,
                    minWidth: 0
                  }}>
                  <CalendarOutlined style={{ fontSize: '1.25rem', color: theme.palette.text.secondary, flexShrink: 0 }} />
                  <Typography variant="body2" sx={{ flex: 1 }}>
                    <Typography component="span" sx={{ textTransform: 'capitalize' }}>
                      {subscription.plan.billingInterval || 'Monthly'}
                    </Typography>
                    <Typography component="span" variant="caption" color="textSecondary" sx={{ ml: 1 }}>
                      since {new Date(subscription.currentPeriodStart).toLocaleDateString()}
                    </Typography>
                  </Typography>
                  <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                    <Tooltip title="Sync from Stripe">
                      <IconButton size="small" onClick={() => syncSubscription(true)} disabled={syncing}>
                        <ReloadOutlined style={{ fontSize: '0.9rem' }} />
                      </IconButton>
                    </Tooltip>
                    {!subscription.cancelAtPeriodEnd && (
                      <Button size="small" color="error" variant="text" onClick={() => setCancelDialogOpen(true)}>
                        Cancel
                      </Button>
                    )}
                  </Stack>
                </Stack>
              </Stack>

              {/* Payment dates */}
              {(subscription.latestPaymentDate || subscription.nextPaymentDate) && (
                <>
                  <Divider />
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} divider={<Divider orientation="vertical" flexItem />}>
                    {subscription.latestPaymentDate && (
                      <Stack
                        direction="row"
                        spacing={1.5}
                        sx={{
                          alignItems: "center",
                          flex: 1,
                          minWidth: 0
                        }}>
                        <CheckCircleOutlined style={{ fontSize: '1.25rem', color: theme.palette.success.main, flexShrink: 0 }} />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="caption" color="textSecondary">Last payment</Typography>
                          <Typography variant="body2">
                            {new Date(subscription.latestPaymentDate).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
                          </Typography>
                        </Box>
                      </Stack>
                    )}
                    {subscription.nextPaymentDate && (
                      <Stack
                        direction="row"
                        spacing={1.5}
                        sx={{
                          alignItems: "center",
                          flex: 1,
                          minWidth: 0
                        }}>
                        <CalendarOutlined style={{ fontSize: '1.25rem', color: theme.palette.primary.main, flexShrink: 0 }} />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="caption" color="textSecondary">Next payment</Typography>
                          <Typography variant="body2">
                            {subscription.cancelAtPeriodEnd ? (
                              <Typography component="span" variant="body2" sx={{
                                color: "text.disabled"
                              }}>Cancelled — no future charges</Typography>
                            ) : (
                              <>
                                {subscription.plan.price > 0 && (
                                  <Typography component="span" color="primary" variant="body2" sx={{
                                    fontWeight: 600
                                  }}>
                                    ${subscription.plan.price.toFixed(2)}
                                  </Typography>
                                )}
                                {subscription.plan.price > 0 && ' on '}
                                {new Date(subscription.nextPaymentDate).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
                              </>
                            )}
                          </Typography>
                        </Box>
                      </Stack>
                    )}
                  </Stack>
                </>
              )}
            </Stack>
          </CardContent>
        </Card>

        {/* Invoices — collapsible */}
        <Card>
          <CardContent sx={{ py: 1.5, '&:last-child': { pb: invoicesOpen && invoices.length > 0 ? 0 : 1.5 } }}>
            <Button
              fullWidth
              color="inherit"
              onClick={() => setInvoicesOpen(!invoicesOpen)}
              startIcon={invoicesOpen ? <DownOutlined style={{ fontSize: '0.75rem' }} /> : <RightOutlined style={{ fontSize: '0.75rem' }} />}
              endIcon={
                invoices.length > 0 ? (
                  <Chip label={invoices.length} size="small" sx={{ height: 20, '& .MuiChip-label': { px: 0.75, fontSize: '0.7rem' } }} />
                ) : null
              }
              sx={{ justifyContent: 'flex-start', textTransform: 'none', color: 'text.primary', px: 0, '&:hover': { bgcolor: 'transparent' } }}
            >
              <Typography variant="body2" sx={{
                fontWeight: 500
              }}>Invoices</Typography>
            </Button>
            <Collapse in={invoicesOpen}>
              {invoicesLoading ? (
                <LinearProgress sx={{ my: 1 }} />
              ) : invoices.length > 0 ? (
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Invoice</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Amount</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell align="right" />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {invoices.map((invoice) => (
                        <TableRow key={invoice.id} hover>
                          <TableCell>
                            <Typography variant="body2">{invoice.number || 'Draft'}</Typography>
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2">
                              {new Date(invoice.created).toLocaleDateString()}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2">
                              ${invoice.amount.toFixed(2)} {invoice.currency}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <Chip label={invoice.status.toUpperCase()} color={getInvoiceStatusColor(invoice.status)} size="small" />
                          </TableCell>
                          <TableCell align="right">
                            <Stack direction="row" spacing={0.5} sx={{
                              justifyContent: "flex-end"
                            }}>
                              {invoice.invoicePdf && (
                                <Tooltip title="Download PDF">
                                  <IconButton size="small" onClick={() => handleDownloadInvoice(invoice.invoicePdf)} color="primary">
                                    <DownloadOutlined />
                                  </IconButton>
                                </Tooltip>
                              )}
                              {invoice.hostedInvoiceUrl && (
                                <Tooltip title="View Invoice">
                                  <IconButton size="small" onClick={() => window.open(invoice.hostedInvoiceUrl, '_blank')}>
                                    <FileTextOutlined />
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
              ) : (
                <Typography variant="caption" color="textSecondary" sx={{ py: 1, display: 'block' }}>
                  No invoices yet
                </Typography>
              )}
            </Collapse>
          </CardContent>
        </Card>
      </Stack>

      {/* Cancel Subscription Dialog */}
      <Dialog
        open={cancelDialogOpen}
        onClose={() => setCancelDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <ExclamationCircleOutlined style={{ color: theme.palette.warning.main, fontSize: '1.5rem' }} />
            <Typography variant="h4">Cancel Subscription</Typography>
          </Stack>
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography>
              Are you sure you want to cancel your subscription? Your subscription will remain active until the end of your current billing period.
            </Typography>
            <Alert severity="warning">
              <Typography variant="body2">
                <strong>What happens when you cancel:</strong>
              </Typography>
              <ul style={{ margin: '8px 0', paddingLeft: '20px' }}>
                <li>Access continues until {new Date(subscription.currentPeriodEnd).toLocaleDateString()}</li>
                <li>No further charges will be made</li>
                <li>You can reactivate anytime before the end date</li>
                <li>After cancellation, you'll lose access to premium features</li>
              </ul>
            </Alert>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCancelDialogOpen(false)} disabled={cancelling}>
            Keep Subscription
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleCancelSubscription}
            disabled={cancelling}
            startIcon={cancelling ? null : <CloseCircleOutlined />}
          >
            {cancelling ? 'Cancelling...' : 'Yes, Cancel Subscription'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Plans Dialog */}
      <Dialog
        open={plansDialogOpen}
        onClose={() => setPlansDialogOpen(false)}
        maxWidth="lg"
        fullWidth
      >
        <DialogTitle>
          <Typography variant="h4">Choose Your Plan</Typography>
        </DialogTitle>
        <DialogContent>
          <Grid container spacing={3} sx={{ mt: 0.5 }}>
            {plans.map((plan) => (
              <Grid
                key={plan.planId}
                size={{
                  xs: 12,
                  md: 4
                }}>
                <Card
                  variant="outlined"
                  sx={{
                    height: '100%',
                    border: plan.planId === subscription.planId ? `2px solid ${theme.palette.primary.main}` : undefined,
                    position: 'relative'
                  }}
                >
                  {plan.highlightText && (
                    <Chip
                      label={plan.highlightText}
                      color="primary"
                      size="small"
                      sx={{
                        position: 'absolute',
                        top: 16,
                        right: 16
                      }}
                    />
                  )}
                  <CardContent>
                    <Stack spacing={2}>
                      <Box
                        sx={{
                          width: 50,
                          height: 50,
                          borderRadius: 2,
                          bgcolor: theme.palette[getPlanColor(plan.planId)]?.lighter || theme.palette.primary.lighter,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: theme.palette[getPlanColor(plan.planId)]?.main || theme.palette.primary.main
                        }}
                      >
                        {getPlanIcon(plan.planId)}
                      </Box>

                      <Typography variant="h4">{plan.name}</Typography>
                      <Typography variant="body2" color="textSecondary" sx={{ minHeight: 40 }}>
                        {plan.description}
                      </Typography>

                      {plan.planId !== 'enterprise' ? (
                        <Stack direction="row" spacing={1} sx={{
                          alignItems: "baseline"
                        }}>
                          <Typography variant="h3">${plan.price}</Typography>
                          <Typography variant="body1" color="textSecondary">
                            / {plan.billingInterval}
                          </Typography>
                        </Stack>
                      ) : (
                        <Typography variant="h5" color="textSecondary">
                          Custom Pricing
                        </Typography>
                      )}

                      <Divider />

                      <Stack spacing={1}>
                        <Typography variant="subtitle2" sx={{
                          fontWeight: 600
                        }}>
                          {plan.features.length} Features Included
                        </Typography>
                        <Typography variant="caption" color="textSecondary">
                          {plan.resourceLimits.maxProjects === -1 ? 'Unlimited' : plan.resourceLimits.maxProjects} Projects,{' '}
                          {plan.resourceLimits.maxParticipants === -1 ? 'Unlimited' : plan.resourceLimits.maxParticipants} Participants
                        </Typography>
                      </Stack>

                      <Button
                        variant={plan.planId === subscription.planId ? 'outlined' : 'contained'}
                        fullWidth
                        disabled={plan.planId === subscription.planId}
                        onClick={() => plan.planId === 'enterprise' ? router.push('/enterprise') : handleUpgrade(plan.planId)}
                      >
                        {plan.planId === subscription.planId ? 'Current Plan' : plan.planId === 'enterprise' ? 'Contact Sales' : 'Select Plan'}
                      </Button>
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
            ))}
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPlansDialogOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default SubscriptionCard;
