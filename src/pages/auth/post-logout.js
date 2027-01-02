import { useEffect } from 'react';
import { useRouter } from 'next/router';
import { Container, Typography, Box } from '@mui/material';
import { tellOtherTabs } from 'store/sessionWatch';

const PostLogout = () => {
  const router = useRouter();

  useEffect(() => {
    // Clear any remaining client-side storage
    if (typeof window !== 'undefined') {
      if (localStorage) {
        localStorage.clear();
      }
      if (sessionStorage) {
        sessionStorage.clear();
      }
      // Other open tabs check who they show: here nobody, so they load again and ask to sign in
      tellOtherTabs({ signedOut: true });
    }

    // Redirect to projects after a brief delay
    const timeout = setTimeout(() => {
      router.replace('/projects');
    }, 2000);

    return () => clearTimeout(timeout);
  }, [router]);

  return (
    <Container maxWidth="sm">
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh'
        }}
      >
        <Typography variant="h4" gutterBottom>
          You have been logged out
        </Typography>
        <Typography
          variant="body1"
          sx={{
            color: "text.secondary",
            mb: 3
          }}>
          Redirecting you to the sign-in page...
        </Typography>
        <Typography variant="body2" sx={{
          color: "text.secondary"
        }}>
          If you are not redirected automatically, <a href="/projects">click here</a>.
        </Typography>
      </Box>
    </Container>
  );
};

export default PostLogout;