// next
import Image from 'next/image';
import NextLink from 'next/link';

// material-ui
import { Box, Button, Grid, Stack, Typography } from '@mui/material';

// project import
import { APP_DEFAULT_PATH } from 'config';
import Layout from 'layout';
import Page from 'components/Page';

// assets
const error404 = '/assets/images/maintenance/Error404.png';
const TwoCone = '/assets/images/maintenance/TwoCone.png';

// ==============================|| ERROR 404 - MAIN ||============================== //

function Error404() {
  return (
    <Page title="404">
      <Stack
        sx={{
          alignItems: "center",
          justifyContent: "center",
          mt: -10,
          ml: -10,
          width: 'calc(100% + 80px)',
          minHeight: '100vh',
          pt: 1.5,
          pb: 1,
          overflow: 'hidden'
        }}>
        <Box sx={{ pt: 10, pl: 10 }}>
          <Stack direction="row">
            <Grid
              item
              sx={{
                position: 'relative',
                width: { xs: 250, sm: 590 },
                height: { xs: 130, sm: 300 }
              }}
            >
              <Image src={error404} alt="mantis" layout="fill" />
            </Grid>
            <Grid item sx={{ position: 'relative' }}>
              <Box sx={{ position: 'absolute', top: 60, left: -40, width: { xs: 130, sm: 390 }, height: { xs: 115, sm: 330 } }}>
                <Image src={TwoCone} alt="mantis" layout="fill" />
              </Box>
            </Grid>
          </Stack>
        </Box>
        <Box sx={{ pt: 10, pl: 10 }}>
          <Stack
            spacing={2}
            sx={{
              justifyContent: "center",
              alignItems: "center"
            }}>
            <Typography variant="h1">Page Not Found</Typography>
            <Typography color="textSecondary" align="center" sx={{ width: { xs: '73%', sm: '61%' } }}>
              The page you are looking was moved, removed, renamed, or might never exist!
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

Error404.getLayout = function getLayout(page) {
  return <Layout variant="blank">{page}</Layout>;
};

export default Error404;
