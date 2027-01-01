import { useState } from 'react';

// material-ui
import { Alert, Button, CircularProgress, FormControlLabel, Radio, RadioGroup, Stack, Typography } from '@mui/material';

// project import
import MainCard from 'components/MainCard';
import { signInTime, useDispatch } from 'store';
import { refusalOf } from 'store/api/organizationApi';
import { useChooseSignInTimesMutation, useGetSignInTimesQuery } from 'store/api/signInTimesApi';
import { openSnackbar } from 'store/reducers/snackbar';

const HOUR = 60 * 60;
const inWords = (seconds) => {
  if (seconds < HOUR) return `${seconds / 60} minutes`;
  return seconds > 24 * HOUR ? `${seconds / (24 * HOUR)} days` : `${seconds / HOUR} hours`;
};
const NAMES = { normal: 'Normal', strict: 'Strict' };

// ==============================|| ORGANIZATION SETTINGS - AUTOMATIC SIGN-OUT ||============================== //

const SignInTimesCard = () => {
  const dispatch = useDispatch();
  const { data, isError, refetch } = useGetSignInTimesQuery(undefined, { refetchOnMountOrArgChange: true });
  const [choose, { isLoading: isSaving }] = useChooseSignInTimesMutation();
  const [picked, setPicked] = useState(null);
  const [error, setError] = useState('');
  const choice = picked ?? data?.choice;

  const handleSave = async () => {
    setError('');
    try {
      await choose(choice).unwrap();
      setPicked(null);
      signInTime.refresh(); // it counts for the admin too
      dispatch(openSnackbar({ open: true, message: 'Automatic sign-out saved', variant: 'alert', alert: { color: 'success' }, close: false }));
    } catch (refused) {
      setError(refusalOf(refused, 'This could not be saved. Please try again.'));
    }
  };

  return (
    <MainCard title="Automatic Sign-out">
      <Stack spacing={2} sx={{
        alignItems: "flex-start"
      }}>
        <Typography sx={{
          color: "text.secondary"
        }}>
          People who leave their computer are signed out after a while. Two minutes before, a window asks whether they are still there.
        </Typography>
        {!data && !isError && <CircularProgress size={24} />}
        {!data && isError && <Alert severity="warning" action={<Button color="inherit" size="small" onClick={refetch}>Try Again</Button>}>This setting could not be loaded.</Alert>}
        {data && (
          <>
            <RadioGroup aria-label="Automatic sign-out" value={choice} onChange={(event) => setPicked(event.target.value)} sx={{ gap: 1 }}>
              {Object.entries(data.choices).map(([name, { unused, whole }]) => (
                <FormControlLabel
                  key={name}
                  value={name}
                  control={<Radio />}
                  label={
                    <>
                      <Typography variant="subtitle1">{NAMES[name]}</Typography>
                      <Typography variant="body2" sx={{
                        color: "text.secondary"
                      }}>
                        {`After ${inWords(unused)} without activity, and ${inWords(whole)} after signing in at the latest`}
                      </Typography>
                    </>
                  }
                />
              ))}
            </RadioGroup>
            <Typography variant="body2" sx={{
              color: "text.secondary"
            }}>
              This counts at once for everybody in your organization. Somebody who also belongs to another organization gets the stricter of the two.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
            <Button variant="contained" onClick={handleSave} disabled={isSaving || choice === data.choice}>Save Changes</Button>
          </>
        )}
      </Stack>
    </MainCard>
  );
};

export default SignInTimesCard;
