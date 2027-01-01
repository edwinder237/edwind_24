import { createHandler } from '../../../lib/api/createHandler';
import { appendSetCookie, buildUseCookie } from '../../../lib/auth/sessionIdentity.js';

/** The caller is using the app now (utils/signInUse.js). A sign-in that ended doesn't come this far */
export default createHandler({
  scope: 'auth',
  newcomers: true,
  switching: true,
  POST: async (req, res) => {
    appendSetCookie(res, [buildUseCookie(req.auth)]);
    return res.status(200).json({ success: true });
  }
});
