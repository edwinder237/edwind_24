import { createContext, useContext, useRef } from 'react';
import PropTypes from 'prop-types';
import dynamic from 'next/dynamic';
import { Button, Dialog, Stack, Typography } from '@mui/material';
import Loader from 'components/Loader';

/** Set by dialogWhenOpened: the part is a dialog, opened and closed by the page */
const AsDialog = createContext(null);

/** In the place of a part that is on its way, or that didn't come */
const NotHereYet = ({ error, retry }) => {
  const dialog = useContext(AsDialog);
  if (!error) return <Loader />;
  const message = (
    <Stack spacing={2} role="alert" sx={{ alignItems: 'center', justifyContent: 'center', minHeight: 240, textAlign: 'center', p: 3 }}>
      <Typography variant="h5">This part couldn&apos;t be loaded</Typography>
      <Typography sx={{
        color: "text.secondary"
      }}>There was no connection, or the app was updated since you opened this page.</Typography>
      <Stack direction="row" spacing={2}>
        <Button variant="contained" onClick={() => window.location.reload()}>Reload the page</Button>
        <Button variant="outlined" onClick={retry}>Try again</Button>
        {dialog?.onClose && <Button onClick={dialog.onClose}>Close</Button>}
      </Stack>
    </Stack>
  );
  return dialog ? <Dialog open={dialog.open} onClose={dialog.onClose}>{message}</Dialog> : message;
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

/**
 * A part that is a dialog itself (it holds its own <Dialog open onClose>). Nothing is drawn or asked for until `open`
 * is true for the first time; after that it stays, as a dialog does. When it can't be loaded, the same message shows
 * in a dialog of its own, opened and closed with the part's `open` and `onClose`, with a "Close" button.
 * usage: const ProjectDetailsDialog = dialogWhenOpened(() => import('./ProjectDetailsDialog'));
 */
export const dialogWhenOpened = (load) => {
  const Part = loadWhenOpened(load);
  const DialogWhenOpened = (props) => {
    const opened = useRef(false);
    if (props.open) opened.current = true;
    if (!opened.current) return null;
    return (
      <AsDialog.Provider value={{ open: props.open, onClose: props.onClose }}>
        <Part {...props} />
      </AsDialog.Provider>
    );
  };
  DialogWhenOpened.propTypes = { open: PropTypes.bool.isRequired, onClose: PropTypes.func };
  return DialogWhenOpened;
};

export default loadWhenOpened;
