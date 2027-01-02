// material-ui
import { Typography } from '@mui/material';

// project import
import MainCard from 'components/MainCard';

// ==============================|| TAB - PASSWORD CHANGE ||============================== //

const TabPassword = () => (
  <MainCard title="Change Password">
    <Typography>Your password belongs to the sign-in service, so it can&apos;t be changed here.</Typography>
  </MainCard>
);

export default TabPassword;
