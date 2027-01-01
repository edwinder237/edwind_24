// material-ui
import { Link, Stack, Typography } from '@mui/material';

// project import
import LegalLink from 'components/LegalLink';

const Footer = () => (
  <Stack
    direction="row"
    sx={{
      justifyContent: "space-between",
      alignItems: "center",
      p: '24px 16px 0px',
      mt: 'auto'
    }}>
    <Typography variant="caption">
      &copy; <Link href="https://www.lumeve.ca" target="_blank" color="inherit" underline="hover">Lumeve</Link> All rights reserved
    </Typography>
    <Stack
      spacing={1.5}
      direction="row"
      sx={{
        justifyContent: "space-between",
        alignItems: "center"
      }}>
      <LegalLink type="privacy" variant="caption" color="textPrimary">
        Privacy
      </LegalLink>
      <LegalLink type="terms" variant="caption" color="textPrimary">
        Terms
      </LegalLink>
    </Stack>
  </Stack>
);

export default Footer;
