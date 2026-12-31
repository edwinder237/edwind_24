import PropTypes from 'prop-types';

// material-ui
import { Alert, Typography } from '@mui/material';

/**
 * "Example": tells the person that a page doesn't show their own data. It goes first in the page and
 * stays in sight under the header while the page scrolls. Take it off a page once its data is real.
 */
const ExampleNotice = ({ what = 'The numbers', children }) => (
  <Alert
    role="note"
    severity="warning"
    variant="border"
    sx={{ position: 'sticky', top: 60, zIndex: (theme) => theme.zIndex.appBar - 1, mb: 3 }}
  >
    <Typography component="span" variant="subtitle1" sx={{ mr: 0.5 }}>
      Example
    </Typography>{' '}
    {what} on this page are examples, not your own data. {children}
  </Alert>
);

ExampleNotice.propTypes = {
  what: PropTypes.string,
  children: PropTypes.node
};

export default ExampleNotice;
