import { csrfHeader } from '../../utils/csrfHeader';
import { planLimitRefused } from '../../utils/planLimits';

/**
 * The data cache sends its requests the way the app's axios does (utils/axios.js), so that moving a
 * screen to the cache loses nothing:
 * - a change carries the CSRF header;
 * - a change refused for the plan's limits opens the plan dialog (never a read: a read in the background
 *   would open it with nobody asking);
 * - a read that gets no answer, or a 5xx, is asked at most twice more, after 2 and then 4 seconds, as long
 *   as a screen still shows it. A read is any question of the cache, also one sent as a POST (axios only
 *   asks a GET again, which is how it tells reads apart). A change is never sent twice: the server may
 *   have saved it already;
 * - the two minutes before giving up are set on the request itself (fetchBaseQuery's timeout).
 */

/** How long to wait before each further try: replaced in tests */
export const retries = { waits: [2000, 4000] };

const methodOf = (args) => (typeof args === 'string' ? 'GET' : (args?.method || 'GET')).toUpperCase();

/** No answer at all (network, timeout), or the server failed (5xx) */
const worthAgain = (error) => error?.status === 'FETCH_ERROR' || error?.status === 'TIMEOUT_ERROR'
  || [error?.status, error?.originalStatus].some((status) => status >= 500 && status < 600);

/**
 * A screen still shows this answer: the cache has a subscription to it. Redux Toolkit 2 keeps the subscriptions
 * in its middleware and copies them to the store only now and then, so the cache passes its own count.
 */
const stillShown = (api, subscribers) => subscribers(api) > 0;

const pause = (ms, signal) => new Promise((done) => {
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); done(); }, { once: true });
});

export const likeTheAppsAxios = (ask, { subscribers = () => 1 } = {}) => async (args, api, extraOptions) => {
  const method = methodOf(args);
  const csrf = csrfHeader(method);
  const sent = Object.keys(csrf).length ? { ...args, headers: { ...args.headers, ...csrf } } : args;

  let answer = await ask(sent, api, extraOptions);

  if (api.type === 'mutation') {
    if (answer.error) await planLimitRefused(answer.error.status, answer.error.data);
    return answer;
  }

  for (const wait of retries.waits) {
    if (!worthAgain(answer.error)) break;
    await pause(wait, api.signal);
    if (api.signal?.aborted || !stillShown(api, subscribers)) break;
    answer = await ask(sent, api, extraOptions);
  }
  return answer;
};
