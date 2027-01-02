// third-party
import { FormattedMessage } from 'react-intl';

// material-ui
import { Container, Grid, Typography } from '@mui/material';

// third party
import { motion } from 'framer-motion';

// ==============================|| LANDING - NUMBER BLOCK PAGE ||============================== //

const NumberBlock = () => (
  <Container>
    <Grid
      container
      spacing={2}
      sx={{
        alignItems: "center",
        mt: { md: 15, xs: 2.5 },
        mb: { md: 10, xs: 2.5 }
      }}>
      <Grid
        size={{
          xs: 12,
          sm: 6,
          md: 4
        }}>
        <motion.div
          initial={{ opacity: 0, translateY: 550 }}
          animate={{ opacity: 1, translateY: 0 }}
          transition={{
            type: 'spring',
            stiffness: 150,
            damping: 30,
            delay: 0.2
          }}
        >
          <Grid container spacing={2} sx={{
            alignItems: "center"
          }}>
            <Grid>
              <Typography variant="h2" sx={{ minWidth: 80, textAlign: 'right' }}>
                100+
              </Typography>
            </Grid>
            <Grid size="grow">
              <Grid container spacing={1}>
                <Grid size={12}>
                  <Typography variant="h4" sx={{ fontWeight: 600 }}>
                    <FormattedMessage id="landing.numbers.courses" />
                  </Typography>
                </Grid>
                <Grid size={12}>
                  <Typography variant="body1">
                    <FormattedMessage id="landing.numbers.coursesDesc" />
                  </Typography>
                </Grid>
              </Grid>
            </Grid>
          </Grid>
        </motion.div>
      </Grid>
      <Grid
        size={{
          xs: 12,
          sm: 6,
          md: 4
        }}>
        <motion.div
          initial={{ opacity: 0, translateY: 550 }}
          animate={{ opacity: 1, translateY: 0 }}
          transition={{
            type: 'spring',
            stiffness: 150,
            damping: 30,
            delay: 0.4
          }}
        >
          <Grid container spacing={2} sx={{
            alignItems: "center"
          }}>
            <Grid>
              <Typography variant="h2" sx={{ minWidth: 80, textAlign: 'right' }}>
                500+
              </Typography>
            </Grid>
            <Grid size="grow">
              <Grid container spacing={1}>
                <Grid size={12}>
                  <Typography variant="h4" sx={{ fontWeight: 600 }}>
                    <FormattedMessage id="landing.numbers.participants" />
                  </Typography>
                </Grid>
                <Grid size={12}>
                  <Typography variant="body1">
                    <FormattedMessage id="landing.numbers.participantsDesc" />
                  </Typography>
                </Grid>
              </Grid>
            </Grid>
          </Grid>
        </motion.div>
      </Grid>
      <Grid
        size={{
          xs: 12,
          sm: 6,
          md: 4
        }}>
        <motion.div
          initial={{ opacity: 0, translateY: 550 }}
          animate={{ opacity: 1, translateY: 0 }}
          transition={{
            type: 'spring',
            stiffness: 150,
            damping: 30,
            delay: 0.6
          }}
        >
          <Grid container spacing={2} sx={{
            alignItems: "center"
          }}>
            <Grid>
              <Typography variant="h2" sx={{ minWidth: 80, textAlign: 'right' }}>
                20+
              </Typography>
            </Grid>
            <Grid size="grow">
              <Grid container spacing={1}>
                <Grid size={12}>
                  <Typography variant="h4" sx={{ fontWeight: 600 }}>
                    <FormattedMessage id="landing.numbers.projects" />
                  </Typography>
                </Grid>
                <Grid size={12}>
                  <Typography variant="body1">
                    <FormattedMessage id="landing.numbers.projectsDesc" />
                  </Typography>
                </Grid>
              </Grid>
            </Grid>
          </Grid>
        </motion.div>
      </Grid>
    </Grid>
  </Container>
);

export default NumberBlock;
