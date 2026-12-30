import { useState } from 'react';
import { useRouter } from 'next/router';

// material-ui
import { Alert, IconButton } from '@mui/material';
import CloseIcon from '@ant-design/icons/CloseOutlined';

// project import
import Layout from 'layout';
import Landing from 'sections/landing';
import { getSignInNotice } from 'utils/signInNotice';

// ==============================|| HOME PAGE - ROOT ||============================== //

const HomePage = () => {
  const router = useRouter();
  const { error } = router.query;
  const [showError, setShowError] = useState(true);
  // A notice only for the codes the app knows; anything else in the address shows nothing
  const notice = getSignInNotice(error);

  // Handle dismissing the error alert
  const handleDismissError = () => {
    setShowError(false);
    // Clear the error from URL so it doesn't persist
    router.replace('/', undefined, { shallow: true });
  };

  // Show landing page for all users — authenticated users see "Go to App" in nav
  return (
    <>
      {notice && showError && (
        <Alert
          severity="error"
          action={
            <IconButton
              aria-label="close"
              color="inherit"
              size="small"
              onClick={handleDismissError}
            >
              <CloseIcon />
            </IconButton>
          }
          sx={{
            position: 'fixed',
            top: 80,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 9999,
            maxWidth: '90%',
            boxShadow: 3
          }}
        >
          {notice}
        </Alert>
      )}
      <Landing />
    </>
  );
};

HomePage.getLayout = function getLayout(page) {
  return <Layout variant="landing">{page}</Layout>;
};

export default HomePage;
