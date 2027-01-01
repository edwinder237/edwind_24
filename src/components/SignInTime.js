import { useEffect, useState, useSyncExternalStore } from 'react';

// material-ui
import { Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Stack, Typography } from '@mui/material';

// project import
import Logo from 'components/logo/LogoMain';
import { signInTime, useSelector } from 'store';

const AGAIN_PAGE = '/auth/again';
const inMinutes = (ms) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
const onTop = { zIndex: (theme) => theme.zIndex.tooltip + 1 };

// ==============================|| THE TIME OF A SIGN-IN ||============================== //

/** The last two minutes */
const Warning = ({ endsAt, isLongest }) => {
  const [now, setNow] = useState(() => Date.now());
  const [isRead, setIsRead] = useState(false);
  const [isSaying, setIsSaying] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  useEffect(() => {
    const everySecond = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(everySecond);
  }, []);

  const stay = async () => {
    setIsSaying(true);
    setHasFailed(false);
    try {
      await signInTime.use();
    } catch {
      setHasFailed(true);
    }
    setIsSaying(false);
  };

  const left = <strong>{inMinutes(endsAt - now)}</strong>;
  return (
    <Dialog open={!isRead} role="alertdialog" maxWidth="xs" fullWidth aria-labelledby="sign-in-time" aria-describedby="sign-in-time-text" sx={onTop}>
      <DialogTitle id="sign-in-time">{isLongest ? 'Time to sign in again' : 'Are you still there?'}</DialogTitle>
      <DialogContent>
        <DialogContentText id="sign-in-time-text" component="div">
          {isLongest ? (
            <>You will be signed out in {left}, because you signed in a while ago. Then you can sign in again right here. What you typed stays on the page.</>
          ) : (
            <>Nothing happened here for a while. You will be signed out in {left}.</>
          )}
        </DialogContentText>
        {hasFailed && <Alert severity="warning" sx={{ mt: 2 }}>The server could not be reached. Please try again.</Alert>}
      </DialogContent>
      <DialogActions>
        {isLongest ? (
          <Button variant="contained" autoFocus onClick={() => setIsRead(true)}>OK</Button>
        ) : (
          <>
            <Button href="/api/auth/logout">Sign Out</Button>
            <Button variant="contained" autoFocus onClick={stay} disabled={isSaying}>Stay Signed In</Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
};

/** Covers the page, so that nobody reads it meanwhile. The page under it stays as it is, with what was typed */
const Cover = ({ phase }) => {
  const [isOpened, setIsOpened] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const signIn = () => {
    const opened = window.open(AGAIN_PAGE, '_blank', 'popup,width=520,height=720');
    setIsOpened(Boolean(opened));
    setIsBlocked(!opened);
  };

  return (
    <Dialog open fullScreen role="alertdialog" aria-labelledby="sign-in-over" sx={onTop} transitionDuration={0} slotProps={{
      paper: { elevation: 0 }
    }}>
      <Stack
        spacing={3}
        sx={{
          alignItems: "center",
          justifyContent: "center",
          minHeight: '100%',
          p: 3,
          textAlign: 'center'
        }}>
        <Logo />
        {phase === 'over' ? (
          <>
            <Typography variant="h3" id="sign-in-over">You were signed out</Typography>
            <Typography sx={{ maxWidth: 420 }}>
              {isOpened
                ? 'Sign in in the window that just opened. This page then goes on by itself.'
                : 'Sign in again to go on where you were. What you typed is still on this page.'}
            </Typography>
            {isBlocked && (
              <Alert
                severity="info"
                sx={{ maxWidth: 420, textAlign: 'left' }}
                action={<Button size="small" color="inherit" href={AGAIN_PAGE} target="_blank" rel="opener">Open in a new tab</Button>}
              >
                Your browser blocked the window.
              </Alert>
            )}
            <Stack spacing={1} sx={{ width: '100%', maxWidth: 280 }}>
              <Button variant="contained" size="large" autoFocus onClick={signIn}>Sign In</Button>
              <Button color="secondary" onClick={() => window.location.reload()}>Leave without saving</Button>
            </Stack>
          </>
        ) : (
          <>
            <CircularProgress />
            <Typography variant="h3" id="sign-in-over">One moment</Typography>
            {phase === 'unreachable' && (
              <Typography sx={{ maxWidth: 420 }}>
                The server can&apos;t be reached right now. We keep trying. What you typed is still on this page.
              </Typography>
            )}
          </>
        )}
      </Stack>
    </Dialog>
  );
};

/** Back again. What the page said about it was under the cover */
const LostChange = ({ lost }) => (
  <Dialog open role="alertdialog" maxWidth="xs" fullWidth aria-labelledby="lost-change" aria-describedby="lost-change-text" sx={onTop}>
    <DialogTitle id="lost-change">{lost === 'refused' ? 'Your last change was not saved' : 'Your last change may not be saved'}</DialogTitle>
    <DialogContent>
      <DialogContentText id="lost-change-text">You were signed out at that moment. Please check this page and save again.</DialogContentText>
    </DialogContent>
    <DialogActions>
      <Button variant="contained" autoFocus onClick={signInTime.read}>OK</Button>
    </DialogActions>
  </Dialog>
);

/** Warns before a sign-in ends, and lets its person sign in again over the page (utils/signInTime.js) */
const SignInTime = () => {
  const isAuthenticated = useSelector((state) => state.user.isAuthenticated);
  const { phase, endsAt, isLongest, lost } = useSyncExternalStore(signInTime.subscribe, signInTime.now, signInTime.now);
  useEffect(() => {
    if (isAuthenticated) signInTime.start();
    else signInTime.stop();
  }, [isAuthenticated]);

  if (phase === 'warning') return <Warning key={endsAt} endsAt={endsAt} isLongest={isLongest} />;
  if (['asking', 'unreachable', 'over'].includes(phase)) return <Cover phase={phase} />;
  if (phase === 'on' && lost) return <LostChange lost={lost} />;
  return null;
};

export default SignInTime;
