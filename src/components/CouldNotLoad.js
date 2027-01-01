import PropTypes from 'prop-types';
import { Button, Stack, Typography } from '@mui/material';

/**
 * In the place of a page whose data didn't come: the server failed, or there was no connection.
 * Not for a refusal (isDenied in utils/refusalText.js): asking again changes nothing then.
 */
const CouldNotLoad = ({ what, onRetry, onBack }) => (
  <Stack spacing={2} sx={{ alignItems: 'center', justifyContent: 'center', minHeight: '60vh', textAlign: 'center', p: 3 }}>
    <Typography variant="h3">{what} couldn&apos;t be loaded</Typography>
    <Typography sx={{
      color: "text.secondary"
    }}>This is usually temporary. Please try again.</Typography>
    <Stack direction="row" spacing={2}>
      <Button variant="contained" onClick={onRetry}>Try again</Button>
      <Button variant="outlined" onClick={onBack}>Go back</Button>
    </Stack>
  </Stack>
);

CouldNotLoad.propTypes = {
  what: PropTypes.string.isRequired,
  onRetry: PropTypes.func.isRequired,
  onBack: PropTypes.func.isRequired
};

export default CouldNotLoad;
