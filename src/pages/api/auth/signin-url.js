import { createHandler } from '../../../lib/api/createHandler';
import { startSignIn } from '../../../lib/auth/signInStart.js';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';

export default createHandler({
  scope: 'public',
  GET: async (req, res) => {
    // The address carries a one-time value; the cookie remembers it for this browser
    const { url, cookie } = startSignIn({ again: req.query.again === '1' });

    appendSetCookie(res, [cookie]);
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json({ url });
  }
});
