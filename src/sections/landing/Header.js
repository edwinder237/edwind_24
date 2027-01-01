// third-party
import { FormattedMessage } from 'react-intl';

// material-ui
import { useTheme } from '@mui/material/styles';
import { Box, Button, Chip, Container, Grid, Typography } from '@mui/material';

// third party
import { motion } from 'framer-motion';

// project import
import AnimateButton from 'components/@extended/AnimateButton';
import useUser from 'hooks/useUser';

// assets
import { EyeOutlined, DashboardOutlined, ToolOutlined } from '@ant-design/icons';

// ==============================|| LANDING - HERO PAGE ||============================== //

const HeaderPage = () => {
  const theme = useTheme();
  const { user, isAuthenticated } = useUser();
  const requiresCheckout = user?.subscription?.requiresCheckout;

  return (
    <Container sx={{ minHeight: '50vh', display: 'flex', alignItems: 'center', py: 4 }}>
      <Grid
        container
        spacing={2}
        sx={{
          alignItems: "center",
          justifyContent: "space-between",
          pt: { md: 0, xs: 8 },
          pb: { md: 0, xs: 5 }
        }}>
        <Grid
          size={{
            xs: 12,
            lg: 7,
            md: 7
          }}>
          <Grid container spacing={2} sx={{ pr: { lg: 4, md: 2 }, [theme.breakpoints.down('md')]: { pr: 0, textAlign: 'center' } }}>
            <Grid size={12}>
              <motion.div
                initial={{ opacity: 0, translateY: 550 }}
                animate={{ opacity: 1, translateY: 0 }}
                transition={{
                  type: 'spring',
                  stiffness: 150,
                  damping: 30
                }}
              >
                <Typography
                  variant="h1"
                  sx={{ color: 'white',
                    fontSize: { xs: '1.825rem', sm: '2rem', md: '2.5rem' },
                    fontWeight: 700,
                    lineHeight: { xs: 1.3, sm: 1.3, md: 1.3 }
                  }}
                >
                  <FormattedMessage id="landing.hero.headline" />
                </Typography>
              </motion.div>
            </Grid>
            <Grid size={12}>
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
                <Typography
                  variant="h6"
                  component="div"
                  sx={{ color: 'white',
                    fontSize: { xs: '0.875rem', md: '1rem' },
                    fontWeight: 400,
                    lineHeight: { xs: 1.4, md: 1.6 },
                    opacity: 0.85
                  }}
                >
                  <FormattedMessage id="landing.hero.subheadline" />
                </Typography>
              </motion.div>
            </Grid>
            <Grid sx={{ my: 2 }} size={12}>
              <motion.div
                initial={{ opacity: 0, translateY: 550 }}
                animate={{ opacity: 1, translateY: 0 }}
                transition={{
                  type: 'spring',
                  stiffness: 150,
                  damping: 30,
                  delay: 0.35
                }}
              >
                <Chip
                  label={<FormattedMessage id="landing.hero.trialBadge" />}
                  sx={{
                    bgcolor: 'rgba(255,255,255,0.1)',
                    color: 'white',
                    border: `1px solid ${theme.palette.primary.main}`,
                    fontWeight: 500,
                    fontSize: '0.8rem'
                  }}
                />
              </motion.div>
            </Grid>
            <Grid sx={{ mb: 1 }} size={12}>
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
                <Grid container spacing={2} sx={{ justifyContent: { xs: 'center', md: 'flex-start' } }}>
                  {isAuthenticated ? (
                    <Grid>
                      <AnimateButton>
                        <Button
                          size="large"
                          variant="contained"
                          startIcon={
                            requiresCheckout
                              ? <ToolOutlined style={{ fontSize: '1.15rem' }} />
                              : <DashboardOutlined style={{ fontSize: '1.15rem' }} />
                          }
                          onClick={() => {
                            window.location.href = requiresCheckout ? '/checkout-required' : '/projects';
                          }}
                          sx={{
                            backgroundColor: requiresCheckout ? '#ed6c02' : theme.palette.primary.main,
                            color: 'white',
                            '&:hover': {
                              backgroundColor: requiresCheckout ? '#e65100' : theme.palette.primary.dark
                            }
                          }}
                        >
                          {requiresCheckout ? 'Complete Setup' : 'Go to App'}
                        </Button>
                      </AnimateButton>
                    </Grid>
                  ) : (
                    <>
                      <Grid>
                        <AnimateButton>
                          <Button
                            size="large"
                            variant="contained"
                            startIcon={<EyeOutlined style={{ fontSize: '1.15rem' }} />}
                            onClick={() => {
                              window.location.href = '/signup';
                            }}
                            sx={{
                              backgroundColor: theme.palette.primary.main,
                              color: 'white',
                              '&:hover': {
                                backgroundColor: theme.palette.primary.dark
                              }
                            }}
                          >
                            <FormattedMessage id="landing.hero.startTrial" />
                          </Button>
                        </AnimateButton>
                      </Grid>
                      <Grid>
                        <AnimateButton>
                          <Button
                            size="large"
                            variant="outlined"
                            onClick={() => {
                              document.getElementById('why-edbahn')?.scrollIntoView({ behavior: 'smooth' });
                            }}
                            sx={{
                              borderColor: theme.palette.primary.main,
                              color: theme.palette.primary.main,
                              '&:hover': {
                                borderColor: theme.palette.primary.dark,
                                backgroundColor: 'rgba(0, 131, 253, 0.04)'
                              }
                            }}
                          >
                            <FormattedMessage id="landing.hero.seeHowItWorks" />
                          </Button>
                        </AnimateButton>
                      </Grid>
                    </>
                  )}
                </Grid>
              </motion.div>
            </Grid>
          </Grid>
        </Grid>
        <Grid
          sx={{ display: { xs: 'none', md: 'flex' }, justifyContent: 'center', alignItems: 'center' }}
          size={{
            xs: 12,
            lg: 5,
            md: 5
          }}>
          <motion.div
            initial={{ opacity: 0, translateX: 550 }}
            animate={{ opacity: 1, translateX: 0 }}
            transition={{
              type: 'spring',
              stiffness: 150,
              damping: 30,
              delay: 0.6
            }}
          >
            <Box
              component="img"
              src="/assets/images/landing/dashboard-preview.png"
              alt="EDBAHN Dashboard - Schedule Planning & Attendance Tracking"
              sx={{
                width: '100%',
                maxWidth: 520,
                height: 'auto',
                borderRadius: 3,
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
                border: '1px solid rgba(255,255,255,0.1)',
                transform: 'perspective(1200px) rotateY(-5deg)',
                transition: 'transform 0.4s ease',
                '&:hover': {
                  transform: 'perspective(1200px) rotateY(0deg)'
                }
              }}
            />
          </motion.div>
        </Grid>
      </Grid>
    </Container>
  );
};

export default HeaderPage;
