// material-ui
import { Box, Typography } from '@mui/material';

// project import
import Navigation from './Navigation';
import SimpleBar from 'components/third-party/SimpleBar';
// The app's version, written in by the build (next.config.js: compiler.define), so package.json stays out of the page
const VERSION = typeof __APP_VERSION__ === 'undefined' ? '' : __APP_VERSION__;

// ==============================|| DRAWER CONTENT ||============================== //

const DrawerContent = () => (
  <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
    <SimpleBar
      sx={{
        flex: 1,
        '& .simplebar-content': {
          display: 'flex',
          flexDirection: 'column'
        },
        '& .simplebar-track': {
          visibility: 'hidden'
        }
      }}
    >
      <Navigation />
    </SimpleBar>
    <Box sx={{ p: 2, textAlign: 'center' }}>
      <Typography variant="caption" sx={{
        color: "text.secondary"
      }}>
        v{VERSION}
      </Typography>
    </Box>
  </Box>
);

export default DrawerContent;
