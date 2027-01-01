import PropTypes from 'prop-types';
import { useMemo, useState } from 'react';
import { Button, Dialog, IconButton, ListItemText, Menu, MenuItem, Stack, Tooltip, Typography } from '@mui/material';
import { SwapHoriz } from '@mui/icons-material';
import MainCard from 'components/MainCard';
import useAgendaClock from 'hooks/useAgendaClock';
import { useDispatch } from 'store';
import { moveParticipantBetweenEvents } from 'store/commands/eventCommands';

const titleOf = (event) => event.title || `Event ${event.id}`;

/** Takes a person off one session and puts them on another: first the list of the others, then a question */
const MoveToEvent = ({ event, others, enrolleeId, name, projectId }) => {
  const dispatch = useDispatch();
  const clock = useAgendaClock();
  const [anchor, setAnchor] = useState(null);
  const [target, setTarget] = useState(null);
  const [isAsking, setIsAsking] = useState(false);
  const [isMoving, setIsMoving] = useState(false);

  const when = ({ start }) =>
    `${clock.print(start, { year: 'numeric', month: 'numeric', day: 'numeric' }, [])} • ${clock.print(start, { hour: '2-digit', minute: '2-digit' }, [])}`;

  // The other sessions of the same course come first: those are the usual ones to go to
  const choices = useMemo(() => {
    const isOther = ({ course }) => !event.course?.id || course?.id !== event.course.id;
    return [...others].sort((a, b) => isOther(a) - isOther(b) || new Date(a.start) - new Date(b.start));
  }, [others, event.course?.id]);

  const move = async () => {
    setIsMoving(true);
    try {
      // It says itself whether the person was moved, and why not
      await dispatch(moveParticipantBetweenEvents({ participantId: enrolleeId, fromEventId: event.id, toEventId: target.id, projectId })).unwrap();
      setIsAsking(false);
    } catch {
      // The question stays, to be tried again
    } finally {
      setIsMoving(false);
    }
  };

  return (
    <>
      <Tooltip title="Move to another event">
        <span>
          <IconButton size="small" aria-label="Move to another event" aria-haspopup="true" onClick={(click) => setAnchor(click.currentTarget)} disabled={others.length === 0}>
            <SwapHoriz sx={{ fontSize: 18 }} />
          </IconButton>
        </span>
      </Tooltip>

      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { maxHeight: 320 } } }}>
        {choices.map((other) => (
          <MenuItem key={other.id} dense onClick={() => { setAnchor(null); setTarget(other); setIsAsking(true); }}>
            <ListItemText primary={titleOf(other)} secondary={when(other)} />
          </MenuItem>
        ))}
      </Menu>

      <Dialog open={isAsking} onClose={() => !isMoving && setIsAsking(false)} maxWidth="xs" fullWidth slotProps={{
        paper: { sx: { bgcolor: 'transparent', boxShadow: 'none' } }
      }}>
        {target && (
          <MainCard title="Confirm Move">
            <Stack spacing={2}>
              <Typography>
                Move <strong>{name}</strong> from <strong>{titleOf(event)}</strong> to <strong>{titleOf(target)}</strong>?
              </Typography>
              <Typography variant="body2" sx={{
                color: "text.secondary"
              }}>{when(target)}</Typography>
              {event.attendanceStatus !== 'scheduled' && (
                <Typography variant="body2" sx={{
                  color: "text.secondary"
                }}>
                  {`"${event.attendanceStatus.replace('_', ' ')}" is recorded at ${titleOf(event)}. That stays, and so they stay there too.`}
                </Typography>
              )}
              <Stack direction="row" spacing={1} sx={{
                justifyContent: "flex-end"
              }}>
                <Button onClick={() => setIsAsking(false)} disabled={isMoving}>Cancel</Button>
                <Button onClick={move} variant="contained" disabled={isMoving}>{isMoving ? 'Moving...' : 'Move'}</Button>
              </Stack>
            </Stack>
          </MainCard>
        )}
      </Dialog>
    </>
  );
};

MoveToEvent.propTypes = {
  event: PropTypes.object.isRequired,
  others: PropTypes.arrayOf(PropTypes.object).isRequired,
  enrolleeId: PropTypes.number.isRequired,
  name: PropTypes.string.isRequired,
  projectId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired
};

export default MoveToEvent;
