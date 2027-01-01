import { useState } from 'react';
import PropTypes from 'prop-types';

// material-ui
import { Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';

// project import
import axios from 'utils/axios';

// assets
import { LogoutOutlined } from '@ant-design/icons';

// The page that tells the other tabs of this browser, and then brings the sign-in
const SIGNED_OUT_PAGE = '/auth/post-logout';

// ==============================|| SIGN OUT EVERYWHERE ||============================== //

/** The button that ends every sign-in of a person, with a question first. Who may do it is decided on the server */
const SignOutEverywhere = ({ address, question, unfinished, onEnded, disabled }) => {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [ended, setEnded] = useState(null); // ended here, not yet at the sign-in service

  const finish = (data) => {
    if (data.isOwn) {
      window.location.href = SIGNED_OUT_PAGE;
      return;
    }
    setOpen(false);
    onEnded();
  };

  const handleOpen = () => {
    setError('');
    setEnded(null);
    setOpen(true);
  };

  const handleClose = () => {
    if (loading) return;
    if (ended) finish(ended);
    else setOpen(false);
  };

  const handleConfirm = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await axios.post(address);
      if (data.isComplete) finish(data);
      else setEnded(data);
    } catch (err) {
      setError(err?.error || 'This did not work. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Button variant="outlined" color="error" startIcon={<LogoutOutlined />} onClick={handleOpen} disabled={disabled}>
        Sign Out Everywhere
      </Button>
      <Dialog open={open} onClose={handleClose} maxWidth="xs" fullWidth aria-labelledby="sign-out-everywhere">
        <DialogTitle id="sign-out-everywhere">Sign out everywhere?</DialogTitle>
        <DialogContent>
          {ended ? <Alert severity="warning">{unfinished}</Alert> : <DialogContentText>{question}</DialogContentText>}
          {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
        </DialogContent>
        <DialogActions>
          {ended ? (
            <Button variant="contained" onClick={() => finish(ended)}>OK</Button>
          ) : (
            <>
              <Button onClick={handleClose} disabled={loading}>Cancel</Button>
              <Button variant="contained" color="error" onClick={handleConfirm} disabled={loading} startIcon={loading ? <CircularProgress size={16} color="inherit" /> : null}>
                {loading ? 'Signing Out...' : 'Sign Out'}
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
};

SignOutEverywhere.propTypes = {
  address: PropTypes.string.isRequired,
  question: PropTypes.string.isRequired,
  unfinished: PropTypes.string.isRequired,
  onEnded: PropTypes.func,
  disabled: PropTypes.bool
};

SignOutEverywhere.defaultProps = { onEnded: () => {}, disabled: false };

export default SignOutEverywhere;
