// next
import Image from 'next/image';
import NextLink from 'next/link';

// material-ui
import { useTheme } from '@mui/material/styles';
import { Box, Button, Stack, Typography, useMediaQuery } from '@mui/material';

// project import
import { APP_DEFAULT_PATH } from 'config';
import Layout from 'layout';
import Page from 'components/Page';

// assets
const error500 = '/assets/images/maintenance/Error500.png';

// ==============================|| ERROR 500 - MAIN ||============================== //

function Error500() {
  const theme = useTheme();
  const matchDownSM = useMediaQuery(theme.breakpoints.down('sm'));

  return (
    <Page title="500">
      <Stack
        sx={{
          alignItems: "center",
          justifyContent: "center",
          minHeight: '100vh'
        }}>
        <Box>
          <Box sx={{ width: { xs: 350, sm: 396 } }}>
            <Image src={error500} alt="mantis" layout="fixed" width={matchDownSM ? 350 : 396} height={matchDownSM ? 325 : 370} />
          </Box>
        </Box>
        <Box>
          <Stack
            sx={{
              justifyContent: "center",
              alignItems: "center"
            }}>
            <Typography align="center" variant={matchDownSM ? 'h2' : 'h1'}>
              Internal Server Error
            </Typography>
            <Typography color="textSecondary" variant="body2" align="center" sx={{ width: { xs: '73%', sm: '70%' }, mt: 1 }}>
              Server error 500. we fixing the problem. please try again at a later stage.
            </Typography>
            <NextLink href={APP_DEFAULT_PATH} passHref>
              <Button variant="contained" sx={{ textTransform: 'none', mt: 4 }}>
                Back To Home
              </Button>
            </NextLink>
          </Stack>
        </Box>
      </Stack>
    </Page>
  );
}

Error500.getLayout = function getLayout(page) {
  return <Layout variant="blank">{page}</Layout>;
};

export default Error500;
