import { useEffect, useRef, useState } from 'react';

// material-ui
import { Alert, Box, Button, Card, CardContent, CircularProgress, Container, Link, Typography } from '@mui/material';

// project import
import Layout from 'layout';
import EmailCodeStep, { messageOf } from 'sections/signup/EmailCodeStep';
import axios from 'utils/axios';

const askForCode = (again) => axios.post('/api/signin/code', { again });

// ==============================|| FIRST SIGN-IN - CONFIRM THE EMAIL ADDRESS ||============================== //

/**
 * Where a first sign-in ends when it doesn't prove whose email address it is. Everybody sees the same
 * words here, whether somebody invited them or not (lib/signup/arrival.js).
 */
const ConfirmEmailPage = () => {
  const [stage, setStage] = useState('asking');
  const [problem, setProblem] = useState('');
  const hasAsked = useRef(false);

  const ask = async () => {
    setStage('asking');
    try {
      await askForCode(false);
      setStage('code');
    } catch (error) {
      setProblem(messageOf(error));
      setStage('refused');
    }
  };

  useEffect(() => {
    if (hasAsked.current) return;
    hasAsked.current = true;
    ask();
  }, []);

  return (
    <Box
      sx={{
        minHeight: '100vh',
        background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)',
        pt: { xs: 10, md: 12 },
        pb: 4
      }}
    >
      <Container maxWidth="sm">
        <Card sx={{ borderRadius: 3, boxShadow: '0 8px 32px rgba(0,0,0,0.2)' }}>
          <CardContent sx={{ p: { xs: 3, md: 4 }, textAlign: 'center' }}>
            {stage === 'asking' && (
              <Box role="status" sx={{ py: 4 }}>
                <CircularProgress />
                <Typography sx={{ mt: 2 }}>One moment, please.</Typography>
              </Box>
            )}

            {stage === 'code' && (
              <EmailCodeStep
                intro={
                  <>
                    Before you come in, we check that this email address is yours. If you have an account here or were invited, you should
                    get an email with a 6-digit code. Type it in here. If no email comes, please try again later. If you are new here,
                    please <Link href="/signup">sign up</Link>.
                  </>
                }
                confirmPath="/api/signin/confirm"
                askAgain={() => askForCode(true)}
                sentAgain="If you have an account here or were invited, you should get a new code. An older one no longer works."
                onConfirmed={() => setStage('confirmed')}
              />
            )}

            {stage === 'confirmed' && (
              <>
                <Typography variant="h5" gutterBottom>
                  Thank You
                </Typography>
                <Typography
                  sx={{
                    color: "text.secondary",
                    mb: 3
                  }}>
                  Your email address is confirmed. Please sign in once more.
                </Typography>
              </>
            )}

            {stage === 'refused' && (
              <>
                <Typography variant="h5" gutterBottom>
                  Confirm Your Email
                </Typography>
                <Alert severity="error" sx={{ mb: 3, textAlign: 'left' }}>
                  {problem}
                </Alert>
                <Button onClick={ask} sx={{ mr: 1 }}>
                  Try again
                </Button>
              </>
            )}

            {['confirmed', 'refused'].includes(stage) && (
              <Button variant="contained" href="/api/auth/login">
                Sign in
              </Button>
            )}
          </CardContent>
        </Card>
      </Container>
    </Box>
  );
};

ConfirmEmailPage.getLayout = function getLayout(page) {
  return <Layout variant="landing">{page}</Layout>;
};

export default ConfirmEmailPage;
