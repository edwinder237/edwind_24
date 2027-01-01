// next
import { useRouter } from 'next/router';

// material-ui
import { Grid, Stack } from '@mui/material';

// project import
import Layout from 'layout';
import Page from 'components/Page';
import ProfileCard from 'sections/apps/profiles/user/ProfileCard';
import ProfileTabs from 'sections/apps/profiles/user/ProfileTabs';
import TabPersonal from 'sections/apps/profiles/user/TabPersonal';
import TabPassword from 'sections/apps/profiles/user/TabPassword';
import SignInsCard from 'sections/apps/profiles/user/SignInsCard';
import TabIntegrations from 'sections/apps/profiles/user/TabIntegrations';

// ==============================|| PROFILE - USER ||============================== //

const UserProfile = () => {
  const router = useRouter();
  const { tab } = router.query;

  return (
    <Page title="User Profile">
      <Grid container spacing={3}>
        <Grid size={12}>
          <ProfileCard />
        </Grid>
        <Grid
          size={{
            xs: 12,
            md: 3
          }}>
          <ProfileTabs />
        </Grid>
        <Grid
          size={{
            xs: 12,
            md: 9
          }}>
          {tab === 'personal' && <TabPersonal />}
          {tab === 'password' && (
            <Stack spacing={3}>
              <TabPassword />
              <SignInsCard />
            </Stack>
          )}
          {tab === 'integrations' && <TabIntegrations />}
        </Grid>
      </Grid>
    </Page>
  );
};

UserProfile.getLayout = function getLayout(page) {
  return <Layout>{page}</Layout>;
};

export async function getStaticPaths() {
  return {
    paths: [
      { params: { tab: 'personal' } },
      { params: { tab: 'password' } },
      { params: { tab: 'integrations' } }
    ],
    fallback: false
  };
}

export async function getStaticProps() {
  return {
    props: {}
  };
}

export default UserProfile;
