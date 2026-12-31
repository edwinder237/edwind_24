import { WorkOS } from '@workos-inc/node';
import { createHandler } from '../../../lib/api/createHandler';
import { appAddress } from '../../../lib/appAddress.js';

const workos = new WorkOS(process.env.WORKOS_API_KEY);

export default createHandler({
  scope: 'public',
  POST: async (req, res) => {
    try {
      const userId = req.cookies.workos_user_id;

      if (!userId) {
        return res.status(401).json({ error: 'Not authenticated' });
      }

      const user = await workos.userManagement.getUser(userId);

      if (!user || !user.email) {
        return res.status(404).json({ error: 'User not found' });
      }

      await workos.userManagement.sendPasswordResetEmail({
        email: user.email,
        passwordResetUrl: `${appAddress()}/password-reset`
      });

      return res.status(200).json({
        success: true,
        message: `Password reset email sent to ${user.email}. Please check your inbox.`
      });
    } catch (error) {
      console.error('Error sending password reset email:', error);

      if (error.code === 'user_not_found') {
        return res.status(404).json({ error: 'User not found' });
      }

      return res.status(500).json({
        error: 'The email to reset your password could not be sent. Try again in a few minutes.'
      });
    }
  }
});
