import PropTypes from 'prop-types';
import { Alert, Button } from '@mui/material';

/**
 * In the place of a list, or of a part of a page, whose data didn't come. Shown empty, it would say that there is
 * nothing. A whole page has CouldNotLoad.
 */
const NotLoaded = ({ what, onRetry }) => (
  <Alert severity="error" action={<Button color="inherit" size="small" onClick={onRetry}>Try again</Button>}>
    {what} couldn&apos;t be loaded. This is usually temporary.
  </Alert>
);

NotLoaded.propTypes = {
  what: PropTypes.string.isRequired,
  onRetry: PropTypes.func.isRequired
};

export default NotLoaded;
