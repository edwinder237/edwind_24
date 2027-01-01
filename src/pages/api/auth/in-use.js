import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie, buildUseCookie } from '../../../lib/auth/sessionIdentity.js';
import { timeLeft } from '../../../lib/auth/signIns.js';

/** How long the caller's sign-in goes on, for utils/signInTime.js. A sign-in that ended doesn't come this far */
export default createHandler({
  scope: 'auth',
  newcomers: true,
  switching: true,
  GET: async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(timeLeft(req.auth));
  },
  /** They are using the app now */
  POST: async (req, res) => {
    appendSetCookie(res, [buildUseCookie(req.auth)]);
    return res.status(200).json(timeLeft({ ...req.auth, lastUsedAt: Math.floor(Date.now() / 1000) }));
  }
});
