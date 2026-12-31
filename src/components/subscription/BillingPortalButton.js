/**
 * ============================================
 * BILLING PORTAL BUTTON COMPONENT
 * ============================================
 *
 * Button that opens Stripe Customer Portal for billing management.
 */

import { useState } from 'react';
import { useOpenBillingPortalMutation, refusalOf } from 'store/api/organizationApi';
import { Button, CircularProgress } from '@mui/material';
import { CreditCardOutlined, Settings } from '@mui/icons-material';

/**
 * BillingPortalButton - Opens Stripe Customer Portal
 *
 * @param {Object} props
 * @param {string} props.variant - MUI Button variant
 * @param {string} props.color - MUI Button color
 * @param {string} props.size - MUI Button size
 * @param {React.ReactNode} props.children - Button content
 * @param {Function} props.onError - Callback on error
 * @param {boolean} props.disabled - Disable the button
 * @param {Object} props.sx - Additional styles
 */
export default function BillingPortalButton({
  variant = 'outlined',
  color = 'primary',
  size = 'medium',
  children,
  onError,
  disabled = false,
  sx = {},
  ...rest
}) {
  const [loading, setLoading] = useState(false);
  const [openBillingPortal] = useOpenBillingPortalMutation();

  const handleClick = async () => {
    if (loading || disabled) return;

    setLoading(true);

    try {
      const data = await openBillingPortal().unwrap();

      // Redirect to Stripe Customer Portal
      if (data.url) {
        window.location.href = data.url;
      }
    } catch (refusal) {
      console.error('Billing portal error:', refusal);
      onError?.(new Error(refusalOf(refusal, 'Failed to open billing portal')));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      variant={variant}
      color={color}
      size={size}
      onClick={handleClick}
      disabled={loading || disabled}
      startIcon={loading ? <CircularProgress size={20} color="inherit" /> : <Settings />}
      sx={sx}
      {...rest}
    >
      {loading ? 'Opening...' : children || 'Manage Billing'}
    </Button>
  );
}
