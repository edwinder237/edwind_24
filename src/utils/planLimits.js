/**
 * A request refused for the plan's limits opens the plan dialog ("Upgrade Plan"). The same rule for the
 * app's axios (utils/axios.js) and for the data cache's changes (store/api/likeTheAppsAxios.js).
 */

const isPlanLimit = (refusal) => Boolean(refusal) && typeof refusal === 'object' && (
  refusal.error === 'Resource limit exceeded' ||
  refusal.error === 'Feature not available' ||
  refusal.reason === 'plan_upgrade_required'
);

/** Where the dialog is opened: replaced in tests */
export const planDialog = {
  open: async (refusal) => {
    try {
      const { showResourceLimitError } = await import('contexts/ResourceLimitContext');
      showResourceLimitError(refusal);
    } catch (_) {
      // The dialog isn't on the page yet (e.g., during SSR)
    }
  }
};

/**
 * Opens the plan dialog when a 403 says the plan's limit was reached, and marks the refusal as shown
 * (`_limitHandled`), so a screen doesn't say it a second time. Answers whether it was a plan limit.
 */
export async function planLimitRefused(status, refusal) {
  if (status !== 403 || !isPlanLimit(refusal)) return false;
  await planDialog.open(refusal);
  refusal._limitHandled = true;
  return true;
}
