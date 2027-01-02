import { useState } from 'react';
import { Box, Button, CircularProgress, Typography } from '@mui/material';
import useUser from 'hooks/useUser';

/**
 * The server could not say who is signed in (no answer, or its database briefly away): not a sign-out. This
 * screen says so and asks again only when "Try again" is pressed, never by itself.
 */
export default function TryAgainScreen() {
  const { refetchUser } = useUser();
  const [retrying, setRetrying] = useState(false);

  const handleRetry = async () => {
    setRetrying(true);
    await refetchUser();
    setRetrying(false);
  };

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        minHeight: '100vh',
        gap: 2
      }}
    >
      {retrying ? (
        <>
          <CircularProgress />
          <Typography variant="body1" sx={{
            color: "text.secondary"
          }}>
            Reconnecting...
          </Typography>
        </>
      ) : (
        <>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            Service temporarily unavailable
          </Typography>
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              maxWidth: 400,
              textAlign: 'center'
            }}>
            We&apos;re having trouble reaching the server. This is usually temporary.
          </Typography>
          <Button variant="contained" onClick={handleRetry} sx={{ mt: 1 }}>
            Try again
          </Button>
        </>
      )}
    </Box>
  );
}
