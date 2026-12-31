import { useCallback } from 'react';
import { useSelector, useDispatch } from 'store';
import useProjectId from 'hooks/useProjectId';
import { openSnackbar } from 'store/reducers/snackbar';
import eventBus from 'store/events/EventBus';
import { emailSendOutcome } from 'utils/emailSendOutcome';

/**
 * Custom hook for sending participant credential emails
 * Handles domain events, API calls, and user notifications
 * Specific to participant access credentials (not general email sending)
 */
export const useSendParticipantCredentials = () => {
  const dispatch = useDispatch();
  const projectId = useProjectId();
  const projectTitle = useSelector(state => state.projectSettings?.projectInfo?.title);
  const projectInstructors = useSelector(state => state.projectSettings?.projectInstructors || []);

  // Get the primary instructor's email for reply-to (first active instructor)
  const instructorEmail = projectInstructors[0]?.instructor?.email || null;

  const handleSendEmail = useCallback(async ({ participants: emailParticipants, credentials }) => {
    try {
      // Publish domain event
      eventBus.publish('participants.email.send.started', {
        projectId,
        participantsCount: emailParticipants.length,
        credentialTypes: Object.keys(credentials),
        timestamp: new Date().toISOString()
      });

      const response = await fetch('/api/email/send-credentials-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participants: emailParticipants,
          credentials: credentials,
          projectName: projectTitle || 'Training Project',
          projectId,
          instructorEmail
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || 'Failed to send emails');
      }

      const { summary } = result;
      // A warning when nobody was sent anything, saying how many were skipped
      const outcome = emailSendOutcome(summary);
      let message = `${outcome.nobodySent ? '⚠️' : '✅'} ${outcome.headline}\n\n`;
      message += `📧 Emails sent: ${summary.emailsSent}\n`;
      message += `❌ Failed: ${summary.emailsFailed}\n`;
      if (summary.emailsSkipped > 0) {
        message += `⏭️ Skipped: ${summary.emailsSkipped}\n`;
      }
      message += `👥 Total participants: ${summary.totalParticipants}\n`;
      message += `🔑 Credential types: ${summary.credentialTypes}`;

      if (summary.emailsFailed > 0) {
        const failures = result.results.filter(r => r.status === 'failed');
        message += `\n\n⚠️ Email Failures:\n`;
        failures.forEach(failure => {
          message += `• ${failure.participantName} (${failure.participantEmail}): ${failure.error}\n`;
        });
      }

      dispatch(openSnackbar({
        open: true,
        message: message,
        variant: 'alert',
        alert: { color: outcome.color },
        close: false
      }));

      // Publish success event
      eventBus.publish('participants.email.send.completed', {
        projectId,
        emailsSent: summary.emailsSent,
        emailsFailed: summary.emailsFailed,
        emailsSkipped: summary.emailsSkipped,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      console.error('Failed to send email:', error);

      dispatch(openSnackbar({
        open: true,
        message: `❌ Failed to send emails: ${error.message}`,
        variant: 'alert',
        alert: { color: 'error' },
        close: false
      }));

      // Publish error event
      eventBus.publish('participants.email.send.failed', {
        projectId,
        error: error.message,
        participantsCount: emailParticipants.length,
        timestamp: new Date().toISOString()
      });

      throw error;
    }
  }, [projectTitle, projectId, instructorEmail, dispatch]);

  return { handleSendEmail };
};
