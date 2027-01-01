// next
import Image from 'next/image';
import NextLink from 'next/link';

// material-ui
import { Box, Button, Stack, Typography } from '@mui/material';

// project import
import { APP_DEFAULT_PATH } from 'config';
import Layout from 'layout';
import Page from 'components/Page';

// assets
const construction = '/assets/images/maintenance/under-construction.svg';

// ==============================|| UNDER CONSTRUCTION - MAIN ||============================== //

function UnderConstruction() {
  return (
    <Page title="Under Construction">
      <Stack
        sx={{
          alignItems: "center",
          justifyContent: "center",
          mt: -4,
          ml: -4,
          width: 'calc(100% + 32px)',
          minHeight: '100vh',
          py: 2
        }}>
        <Box sx={{ pt: 4, pl: 4 }}>
          <Box sx={{ position: 'relative', width: { xs: 300, sm: 480 }, height: { xs: 265, sm: 430 } }}>
            <Image src={construction} alt="mantis" layout="fill" />
          </Box>
        </Box>
        <Box sx={{ pt: 4, pl: 4 }}>
          <Stack
            spacing={2}
            sx={{
              justifyContent: "center",
              alignItems: "center"
            }}>
            <Typography variant="h1" align="center">
              Under Construction
            </Typography>
            <Typography color="textSecondary" align="center" sx={{ width: { xs: '73%', sm: '82%' } }}>
              Hey! Please check out this site later. We are doing some maintenance on it right now.
            </Typography>
            <NextLink href={APP_DEFAULT_PATH} passHref>
              <Button variant="contained">Back To Home</Button>
            </NextLink>
          </Stack>
        </Box>
      </Stack>
    </Page>
  );
}

UnderConstruction.getLayout = function getLayout(page) {
  return <Layout variant="blank">{page}</Layout>;
};

export default UnderConstruction;
