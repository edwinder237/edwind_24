import { createHandler } from '../../../lib/api/createHandler';
import { optional, text } from '../../../lib/api/accepts.js';
import { startSignIn } from '../../../lib/auth/signInStart.js';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';

export default createHandler({
  scope: 'public',
  accepts: { GET: { query: { again: optional(text('Whether it is beside an open page')) } } },
  GET: async (req, res) => {
    // The address carries a one-time value; the cookie remembers it for this browser
    const { url, cookie } = startSignIn({ again: req.query.again === '1' });

    appendSetCookie(res, [cookie]);
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json({ url });
  }
});
