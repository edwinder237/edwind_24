import PropTypes from 'prop-types';
import { useEffect, useRef, useState } from 'react';

// material-ui
import { Alert, Box, Button, CircularProgress, InputAdornment, TextField, Typography } from '@mui/material';

// icons
import { MailOutlined } from '@ant-design/icons';

// project import
import axios from 'utils/axios';

/** Has a code emailed. The first one is sent by the page, before it shows the step */
export const sendCode = (email) => axios.post('/api/signup/code', { email });

/** What the server said went wrong, in plain words */
export const messageOf = (error, otherwise = 'Something went wrong. Please check your connection and try again.') =>
  (typeof error?.error === 'string' ? error.error : otherwise);

// ==============================|| SIGN-UP AND FIRST SIGN-IN - CODE FROM THE EMAIL ||============================== //

/**
 * With `email`, the page says which address the code went to. A page that can't tell that somebody gets
 * an email (confirm-email.js) gives its own words in `intro` and `sentAgain`, and its own `askAgain`.
 */
const EmailCodeStep = ({
  email,
  intro,
  confirmPath,
  askAgain = () => sendCode(email),
  sentAgain = 'We sent a new email. The code from an older one no longer works.',
  onConfirmed,
  onChangeAddress
}) => {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const step = useRef(null);

  // The page can be scrolled down from the step before
  useEffect(() => {
    step.current?.scrollIntoView({ block: 'center' });
  }, []);

  // Runs one request at a time, and shows what went wrong
  const run = async (request) => {
    setBusy(true);
    setMessage(null);
    try {
      await request();
    } catch (error) {
      setMessage({ severity: 'error', text: messageOf(error), canSignIn: ['account', 'again'].includes(error?.reason) });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = (event) => {
    event.preventDefault();
    if (busy) return;
    if (code.length !== 6) {
      setMessage({ severity: 'error', text: 'Please type in the 6 numbers from the email.' });
      return;
    }
    run(async () => {
      await axios.post(confirmPath, { email, code });
      onConfirmed();
    });
  };

  const handleNewCode = () => run(async () => {
    await askAgain();
    setCode('');
    setMessage({ severity: 'success', text: sentAgain });
  });

  return (
    <Box component="form" ref={step} onSubmit={handleConfirm} noValidate sx={{ textAlign: 'center' }}>
      <Typography variant="h5" gutterBottom>
        Confirm Your Email
      </Typography>
      <Typography
        variant="body2"
        sx={{
          color: "text.secondary",
          mb: 3,
          overflowWrap: 'anywhere'
        }}>
        {intro ?? (
          <>
            We sent an email to <strong>{email}</strong>. Type in the 6-digit code from it.
          </>
        )}{' '}
        The code works for 10 minutes. Can&apos;t find the email? Look in your spam folder.
      </Typography>

      {message && (
        <Alert severity={message.severity} sx={{ mb: 3, textAlign: 'left' }}>
          {message.text}
        </Alert>
      )}

      <TextField
        fullWidth
        required
        autoFocus
        label="Code"
        value={code}
        // Also takes a code that was pasted with spaces
        onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
        placeholder="123456"
        sx={{ mb: 3 }}
        slotProps={{
          input: {
          startAdornment: (
            <InputAdornment position="start">
              <MailOutlined />
            </InputAdornment>
          )
          },

          htmlInput: { inputMode: 'numeric', autoComplete: 'one-time-code' }
        }} />

      <Button
        type="submit"
        variant="contained"
        size="large"
        disabled={busy}
        sx={{ px: 6, py: 1.2, fontSize: '1rem', backgroundColor: '#1976d2', '&:hover': { backgroundColor: '#1565c0' } }}
      >
        {busy ? <CircularProgress size={24} color="inherit" /> : 'Confirm'}
      </Button>

      <Box sx={{ mt: 2, display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 1 }}>
        <Button variant="text" onClick={handleNewCode} disabled={busy}>
          Send a new code
        </Button>
        {onChangeAddress && (
          <Button variant="text" onClick={onChangeAddress} disabled={busy}>
            Change address
          </Button>
        )}
        {message?.canSignIn && (
          <Button variant="text" href="/api/auth/login">
            Sign in
          </Button>
        )}
      </Box>
    </Box>
  );
};

EmailCodeStep.propTypes = {
  email: PropTypes.string,
  intro: PropTypes.node,
  confirmPath: PropTypes.string.isRequired,
  askAgain: PropTypes.func,
  sentAgain: PropTypes.string,
  onConfirmed: PropTypes.func.isRequired,
  onChangeAddress: PropTypes.func
};

export default EmailCodeStep;
