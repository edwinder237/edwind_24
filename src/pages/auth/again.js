import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';

// material-ui
import { Alert, Box, Button, CircularProgress, Typography } from '@mui/material';

// project import
import { signInTime } from 'store';

// ==============================|| SIGNING IN AGAIN, BESIDE A PAGE THAT IS STILL OPEN ||============================== //

/** Goes to the sign-in, and comes back here with `done`: then the page that waits is told, and this window closes */
const SignInAgain = () => {
  const { isReady, query } = useRouter();
  const isDone = query.done !== undefined;
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (!isReady) return;
    (async () => {
      try {
        if (isDone) {
          await signInTime.refresh();
          window.close();
          return;
        }
        const answer = await fetch('/api/auth/signin-url?again=1');
        const { url } = await answer.json();
        if (!url) throw new Error('no address');
        window.opener = null; // nothing ties this window to the page: that one asks the server by itself
        window.location.replace(url);
      } catch {
        setHasFailed(true);
      }
    })();
  }, [isReady, isDone]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: '100vh', p: 3, textAlign: 'center' }}>
      {isDone && (
        <>
          <Typography variant="h3">You are signed in</Typography>
          <Typography sx={{
            color: "text.secondary"
          }}>You can close this window and go back to your page.</Typography>
        </>
      )}
      {!isDone && !hasFailed && <CircularProgress />}
      {!isDone && hasFailed && (
        <>
          <Alert severity="warning">The sign-in could not be reached. Please try again.</Alert>
          <Button variant="contained" onClick={() => window.location.reload()}>Try Again</Button>
        </>
      )}
    </Box>
  );
};

export default SignInAgain;
