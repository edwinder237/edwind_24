// material-ui
import { Stack, Typography } from '@mui/material';

// project import
import MainCard from 'components/MainCard';
import SignOutEverywhere from 'components/SignOutEverywhere';

// ==============================|| PROFILE - SIGN-INS ||============================== //

const SignInsCard = () => (
  <MainCard title="Your Sign-ins">
    <Stack spacing={2} sx={{
      alignItems: "flex-start"
    }}>
      <Typography variant="body1" sx={{
        color: "text.secondary"
      }}>
        End all your sign-ins, on every device. Use this when you lost a device, or after you changed your password.
      </Typography>
      <SignOutEverywhere
        address="/api/auth/sign-out-everywhere"
        question="You will be signed out on all devices, this one too, and can sign in again right away. Save your work first."
        unfinished="You are signed out on all devices. One step is left, because the sign-in service could not be reached: sign in again and do this once more."
      />
    </Stack>
  </MainCard>
);

export default SignInsCard;
