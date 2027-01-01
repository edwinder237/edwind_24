/**
 * What somebody reads who comes back from connecting a calendar at Google or Microsoft.
 *
 * The server ends there with ?success=<code> or ?error=<code> (api/calendar-integrations). The code comes from the
 * address, so it is looked up only among the codes listed here; anything else gives no notice.
 */

const success = (name, provider) => ({ severity: 'success', text: `Your ${name} calendar is connected.`, provider });
const error = (text, provider) => ({ severity: 'error', text, provider });
const denied = (name, provider) => error(`The connection was not allowed at ${name}. Nothing was connected.`, provider);

const NOT_FINISHED = 'The connection could not be finished. Please start it again from this page.';
const FAILED = 'The connection did not work. Please try again later.';

const CALENDAR_NOTICES = {
  success: {
    google_connected: success('Google', 'google'),
    microsoft_connected: success('Microsoft', 'microsoft')
  },
  error: {
    google_denied: denied('Google', 'google'),
    microsoft_denied: denied('Microsoft', 'microsoft'),
    google_failed: error(FAILED, 'google'),
    microsoft_failed: error(FAILED, 'microsoft'),
    expired_state: error('That took longer than 15 minutes. Please connect again.'),
    invalid_state: error(NOT_FINISHED),
    missing_params: error(NOT_FINISHED)
  }
};

/**
 * @param {object} query - The values in the address
 * @returns {{ severity: 'success'|'error', text: string, provider?: 'google'|'microsoft' } | null}
 */
export function getCalendarNotice(query) {
  const kind = query.success ? 'success' : 'error';
  const code = query[kind];
  return typeof code === 'string' && Object.hasOwn(CALENDAR_NOTICES[kind], code) ? CALENDAR_NOTICES[kind][code] : null;
}
