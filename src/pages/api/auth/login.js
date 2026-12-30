import { createHandler } from '../../../lib/api/createHandler';
import { startSignIn } from '../../../lib/auth/signInStart.js';
import { appendSetCookie } from '../../../lib/auth/sessionIdentity.js';

export default createHandler({
  scope: 'public',
  GET: async (req, res) => {
    // Start a sign-in and send the browser to the identity provider
    const { url, cookie } = startSignIn();

    appendSetCookie(res, [cookie]);
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, url);
  }
});
