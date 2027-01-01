import PropTypes from 'prop-types';
import dynamic from 'next/dynamic';
import { Button, Stack, Typography } from '@mui/material';
import Loader from 'components/Loader';

/** In the place of a part that is on its way, or that didn't come */
const NotHereYet = ({ error, retry }) => {
  if (!error) return <Loader />;
  return (
    <Stack spacing={2} role="alert" sx={{ alignItems: 'center', justifyContent: 'center', minHeight: 240, textAlign: 'center', p: 3 }}>
      <Typography variant="h5">This part couldn&apos;t be loaded</Typography>
      <Typography color="text.secondary">There was no connection, or the app was updated since you opened this page.</Typography>
      <Stack direction="row" spacing={2}>
        <Button variant="contained" onClick={() => window.location.reload()}>Reload the page</Button>
        <Button variant="outlined" onClick={retry}>Try again</Button>
      </Stack>
    </Stack>
  );
};

NotHereYet.propTypes = { error: PropTypes.object, retry: PropTypes.func };

/**
 * A part of a page that is hidden at first: its code is only loaded when it is shown, so the page itself opens sooner.
 * usage: const Checklist = loadWhenOpened(() => import('./Checklist'));
 *
 * Don't catch in the function: a page that was opened before a release asks for files that are gone, and then the
 * person has to read that. What is caught leaves an empty place.
 */
const loadWhenOpened = (load) => dynamic(load, { ssr: false, loading: NotHereYet });

export default loadWhenOpened;
