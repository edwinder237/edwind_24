import { useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from '@mui/material';
import LegalModal from 'components/LegalModal';

/**
 * A link that opens the privacy policy or the terms in their window, over the page one is on.
 * usage: <LegalLink type="privacy">Privacy Policy</LegalLink>
 */
const LegalLink = ({ type, children, sx, ...props }) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <Link component="button" type="button" onClick={() => setIsOpen(true)} sx={{ verticalAlign: 'baseline', ...sx }} {...props}>
        {children}
      </Link>
      <LegalModal open={isOpen} onClose={() => setIsOpen(false)} type={type} />
    </>
  );
};

LegalLink.propTypes = { type: PropTypes.oneOf(['privacy', 'terms']).isRequired, children: PropTypes.node, sx: PropTypes.object };

export default LegalLink;
