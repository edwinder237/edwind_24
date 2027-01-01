import { createHandler } from '../../../lib/api/createHandler';
import { ValidationError } from '../../../lib/errors/index.js';
import { signInService } from '../../../lib/auth/signInService.js';

export default createHandler({
  scope: 'public',
  endsSession: true,
  GET: async (req, res) => {
    // The session id comes from the verified session only
    const sessionId = req.cookies.workos_session_id;
    if (!sessionId) throw new ValidationError('You aren\'t signed in, so there is nothing to sign out of');
    const logoutUrl = signInService().userManagement.getLogoutUrl({ sessionId });

    res.status(200).json({ url: logoutUrl });
  }
});
