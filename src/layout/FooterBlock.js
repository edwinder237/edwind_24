import PropTypes from 'prop-types';
import { useState } from 'react';

// material-ui
import { styled, useTheme } from '@mui/material/styles';
import { Box, Button, Container, Divider, Grid, Link, Stack, Typography } from '@mui/material';

// third party
import { motion } from 'framer-motion';

// project import
import useConfig from 'hooks/useConfig';
import AnimateButton from 'components/@extended/AnimateButton';
import { useCookieConsent } from 'contexts/CookieConsentContext';
import { dialogWhenOpened } from 'components/loadWhenOpened';
import Logo from 'components/logo';
import publicPagePart from 'utils/publicPagePart';

// assets
import { SendOutlined } from '@ant-design/icons';

const LegalModal = dialogWhenOpened(() => import('components/LegalModal'));

// link - custom style
const FooterLink = styled(Link)(({ theme }) => ({
  color: theme.palette.text.secondary,
  '&:hover': {
    color: theme.palette.primary.main
  },
  '&:active': {
    color: theme.palette.primary.main
  }
}));

// ==============================|| LANDING - FOOTER PAGE ||============================== //

const FooterBlock = ({ isFull }) => {
  const theme = useTheme();
  const { presetColor } = useConfig();
  const { openPreferences } = useCookieConsent();
  const textColor = theme.palette.mode === 'dark' ? 'text.primary' : 'background.paper';
  
  const [legalModal, setLegalModal] = useState({ open: false, type: '' });

  const handleLegalClick = (type) => {
    setLegalModal({ open: true, type });
  };

  const handleLegalClose = () => {
    setLegalModal({ open: false, type: '' });
  };



  return (
    <>
      {isFull && (
        <Box
          sx={{
            position: 'relative',
            bgcolor: theme.palette.grey.A700,
            zIndex: 1,
            mt: { xs: 0, md: 13.75 },
            pt: { xs: 8, sm: 7.5, md: 18.75 },
            pb: { xs: 2.5, md: 10 },
            '&:after': {
              content: '""',
              position: 'absolute',
              width: '100%',
              height: '80%',
              bottom: 0,
              left: 0,
              background: `linear-gradient(180deg, transparent 0%, ${theme.palette.grey.A700} 70%)`
            }
          }}
        >
          <Container>
            <Grid
              container
              spacing={2}
              sx={{
                alignItems: "center",
                justifyContent: "space-between"
              }}>
              <Grid
                sx={{ position: 'relative', zIndex: 1 }}
                size={{
                  xs: 12,
                  md: 6
                }}>
                <Grid container spacing={2} sx={{ [theme.breakpoints.down('md')]: { pr: 0, textAlign: 'center' } }}>
                  <Grid size={12}>
                    <Typography variant="subtitle1" sx={{ color: theme.palette.common.white }}>
                      Roadmap
                    </Typography>
                  </Grid>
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
                        variant="h2"
                        sx={{
                          color: theme.palette.common.white,
                          fontWeight: 700
                        }}
                      >
                        Upcoming Release
                      </Typography>
                    </motion.div>
                  </Grid>
                  <Grid size={12}>
                    <Typography variant="body1" sx={{ color: theme.palette.common.white }}>
                      Timeline visualization and Kirkpatrick evaluation model — coming soon to all Professional and Enterprise plans.
                    </Typography>
                  </Grid>
                  <Grid sx={{ my: 2 }} size={12}>
                    <Box sx={{ display: 'inline-block' }}>
                      <AnimateButton>
                        <Button
                          size="large"
                          variant="contained"
                          endIcon={<SendOutlined />}
                          component={Link}
                          {...publicPagePart('contact')}
                        >
                          Contact Us
                        </Button>
                      </AnimateButton>
                    </Box>
                  </Grid>
                </Grid>
              </Grid>
            </Grid>
          </Container>
        </Box>
      )}

      <Box sx={{ pt: isFull ? 0 : 10, pb: 10, bgcolor: theme.palette.grey.A700 }}>
        <Container>
          <Grid container spacing={2}>
            <Grid
              size={{
                xs: 12,
                md: 4
              }}>
              <motion.div
                initial={{ opacity: 0, translateY: 550 }}
                animate={{ opacity: 1, translateY: 0 }}
                transition={{
                  type: 'spring',
                  stiffness: 150,
                  damping: 30
                }}
              >
                <Grid container spacing={2}>
                  <Grid size={12}>
                    <Logo reverse sx={{ width: '180px', height: 'auto' }} />
                  </Grid>
                  <Grid size={12}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 400, color: theme.palette.common.white }}>
                      EDBAHN is a Training Management Application (TMA) that automates the high-complexity aspects of
                      running training sessions, centralizes critical data, and ensures compliance for L&D professionals.
                    </Typography>
                  </Grid>
                </Grid>
              </motion.div>
            </Grid>
            <Grid
              size={{
                xs: 12,
                md: 8
              }}>
              <Grid container spacing={{ xs: 5, md: 2 }}>
                <Grid
                  size={{
                    xs: 6,
                    sm: 4
                  }}>
                  <Stack spacing={{ xs: 3, md: 5 }}>
                    <Typography variant="h5" sx={{ color: textColor, fontWeight: 500 }}>
                      Company
                    </Typography>
                    <Stack spacing={{ xs: 1.5, md: 2.5 }}>
                      <FooterLink
                        {...publicPagePart('contact')}
                        underline="none"
                      >
                        Contact Us
                      </FooterLink>
                    </Stack>
                  </Stack>
                </Grid>
                <Grid
                  size={{
                    xs: 6,
                    sm: 4
                  }}>
                  <Stack spacing={{ xs: 3, md: 5 }}>
                    <Typography variant="h5" sx={{ color: textColor, fontWeight: 500 }}>
                      Legal
                    </Typography>
                    <Stack spacing={{ xs: 1.5, md: 2.5 }}>
                      <FooterLink
                        component="button"
                        underline="none"
                        onClick={() => handleLegalClick('privacy')}
                        sx={{
                          border: 'none',
                          background: 'none',
                          padding: 0,
                          textAlign: 'left',
                          cursor: 'pointer'
                        }}
                      >
                        Privacy Policy
                      </FooterLink>
                      <FooterLink
                        component="button"
                        underline="none"
                        onClick={() => handleLegalClick('terms')}
                        sx={{
                          border: 'none',
                          background: 'none',
                          padding: 0,
                          textAlign: 'left',
                          cursor: 'pointer'
                        }}
                      >
                        Terms of Service
                      </FooterLink>
                      <FooterLink
                        component="button"
                        underline="none"
                        onClick={() => handleLegalClick('license')}
                        sx={{
                          border: 'none',
                          background: 'none',
                          padding: 0,
                          textAlign: 'left',
                          cursor: 'pointer'
                        }}
                      >
                        License Agreement
                      </FooterLink>
                    </Stack>
                  </Stack>
                </Grid>
              </Grid>
            </Grid>
          </Grid>
        </Container>
      </Box>
      <Divider sx={{ borderColor: 'grey.700' }} />
      <Box
        sx={{
          py: 1.5,
          bgcolor: theme.palette.mode === 'dark' ? theme.palette.grey[50] : theme.palette.grey[800]
        }}
      >
        <Container>
          <Grid container spacing={2}>
            <Grid
              size={{
                xs: 12,
                sm: 8
              }}>
              <Typography variant="subtitle2" color="secondary">
                © edbahn by <Link href="https://www.lumeve.ca" target="_blank" color="inherit" underline="hover">Lumeve</Link> All rights reserved
              </Typography>
            </Grid>
            <Grid
              size={{
                xs: 12,
                sm: 4
              }}>
              <Box sx={{ textAlign: { xs: 'left', sm: 'right' } }}>
                <Button
                  variant="text"
                  size="small"
                  onClick={openPreferences}
                  sx={{
                    color: 'text.secondary',
                    textTransform: 'none',
                    fontSize: '0.775rem',
                    '&:hover': {
                      color: 'primary.main'
                    }
                  }}
                >
                  Cookie Preferences
                </Button>
              </Box>
            </Grid>
          </Grid>
        </Container>
      </Box>

      {/* Legal Modal */}
      <LegalModal 
        open={legalModal.open} 
        onClose={handleLegalClose} 
        type={legalModal.type} 
      />
    </>
  );
};

FooterBlock.propTypes = {
  isFull: PropTypes.bool
};

export default FooterBlock;
