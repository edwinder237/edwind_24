// material-ui
import { CardContent, Grid, Skeleton, Stack } from '@mui/material';

// project import
import MainCard from 'components/MainCard';

// ===========================|| SKELETON - PRODUCT CARD ||=========================== //

const ProductPlaceholder = () => (
  <MainCard content={false} boxShadow>
    <Skeleton variant="rectangular" height={220} />
    <CardContent sx={{ p: 2 }}>
      <Grid container spacing={2}>
        <Grid size={12}>
          <Skeleton variant="rectangular" height={20} />
        </Grid>
        <Grid size={12}>
          <Skeleton variant="rectangular" height={45} />
        </Grid>
        <Grid sx={{ pt: '8px !important' }} size={12}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <Skeleton variant="rectangular" height={20} width={90} />
            <Skeleton variant="rectangular" height={20} width={38} />
          </Stack>
        </Grid>
        <Grid size={12}>
          <Stack
            direction="row"
            sx={{
              justifyContent: "space-between",
              alignItems: "center"
            }}>
            <Grid container spacing={1}>
              <Grid>
                <Skeleton variant="rectangular" height={20} width={40} />
              </Grid>
              <Grid>
                <Skeleton variant="rectangular" height={17} width={20} />
              </Grid>
            </Grid>
            <Skeleton variant="rectangular" height={32} width={47} />
          </Stack>
        </Grid>
      </Grid>
    </CardContent>
  </MainCard>
);

export default ProductPlaceholder;
