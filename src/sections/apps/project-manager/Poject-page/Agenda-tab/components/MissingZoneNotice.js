import { useState } from 'react';
import PropTypes from 'prop-types';
import { Alert, Button } from '@mui/material';
import { useDispatch } from 'store';
import { settingsCommands } from 'store/commands';
import { clockName, placeName } from 'utils/projectZone';

/** Above the agenda of a project without a time zone: whose hours these are, and a click that makes them the project's. */
const MissingZoneNotice = ({ projectId, timeZone }) => {
  const dispatch = useDispatch();
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    setIsSaving(true);
    await dispatch(settingsCommands.updateSchedule({ projectId, timezone: timeZone }));
    setIsSaving(false);
  };

  return (
    <Alert
      severity="info"
      // On a phone the button comes below the text
      sx={{
        borderRadius: 0,
        alignItems: 'center',
        flexWrap: { xs: 'wrap', sm: 'nowrap' },
        '& .MuiAlert-message': { flex: '1 1 0' },
        '& .MuiAlert-action': { flexBasis: { xs: '100%', sm: 'auto' }, justifyContent: 'flex-end', p: 0, pl: 2, mr: 0 }
      }}
      action={
        <Button variant="outlined" size="small" onClick={handleSave} disabled={isSaving} sx={{ px: 1.25, whiteSpace: 'nowrap', bgcolor: 'background.paper' }}>
          Use {clockName(timeZone)}
        </Button>
      }
    >
      This project has no time zone yet. You see your own time ({placeName(timeZone)}). The trainer schedule and emails use UTC.
    </Alert>
  );
};

MissingZoneNotice.propTypes = {
  projectId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  timeZone: PropTypes.string.isRequired
};

export default MissingZoneNotice;
