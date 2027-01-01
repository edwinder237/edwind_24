// When the sign-in of this browser ends, and what the page says about it. The server decides (lib/auth/signIns.js):
// here are only its last answer, a timer, and the other tabs, which hear each answer.
//
//   none         nobody is signed in, or the server hasn't said yet
//   on           more than two minutes are left
//   warning      the last two minutes
//   asking       the time is over by this clock, the computer may have slept: the server is asked
//   unreachable  it didn't answer. That says nothing about the sign-in, so it is asked again
//   over         the server says that it ended. What was typed stays on the page, until they have signed in again
//
// In the last three the page is covered, and what it says with it. So `lost` tells them afterwards that a change failed
// meanwhile: 'refused', or 'unknown' when the server may have saved it all the same.
import { csrfHeader } from './csrfHeader.js';

/** In milliseconds */
export const WARNED = 2 * 60 * 1000;
export const ASKED_AGAIN = 10 * 1000;
export const ENDS_KEY = 'edwind:sign-in-ends';
const ADDRESS = '/api/auth/in-use';
const QUESTIONS = [ADDRESS, '/api/user']; // who is signed in, and how long: whoever asks looks at the answer
const COVERED = ['asking', 'unreachable', 'over'];
const LONGEST_TIMER = 24 * 60 * 60 * 1000; // a browser's timer can't wait for some weeks

const NONE = { phase: 'none', endsAt: null, isLongest: false, lost: null };

const FAILED = 'edwind:request-failed';
/** A request of the page failed: its status, or null for no answer. For the app's axios; what goes through fetch is heard by itself */
export function noteFailure(url, method = 'GET', status = null) {
  if (typeof window === 'undefined' || !window.location || !url) return;
  const { origin, pathname } = new URL(url, window.location.href);
  if (origin !== window.location.origin || !pathname.startsWith('/api/') || QUESTIONS.includes(pathname)) return;
  window.dispatchEvent(new CustomEvent(FAILED, { detail: { isChange: !['GET', 'HEAD'].includes(method.toUpperCase()), status } }));
}
const hearFetch = () => {
  const send = window.fetch;
  window.fetch = async (input, init) => {
    const note = (status) => noteFailure(input.url ?? input, init?.method ?? input.method, status);
    try {
      const answer = await send(input, init);
      if (!answer.ok) note(answer.status);
      return answer;
    } catch (error) {
      if (error?.name !== 'AbortError') note(null);
      throw error;
    }
  };
};

/**
 * @param {Object} options
 * @param {(person: Object) => boolean|null} options.isShown - Whether this tab shows this person, as /api/user answers; null: it can't be said
 * @param {Function} [options.ask] - fetch, for tests
 * @param {() => void} [options.loadAgain]
 */
export function createSignInTime({ isShown, ask = (url, init) => window.fetch(url, init), loadAgain = () => window.location.reload() }) {
  let state = NONE;
  let timer = null;
  let question = null;
  let lost = null;
  const listeners = new Set();

  const set = (change) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const waitFor = (ms, then) => {
    clearTimeout(timer);
    timer = setTimeout(then, Math.min(ms, LONGEST_TIMER));
  };

  /** What counts at this moment. Also called after a sleep, when a timer comes late */
  const look = () => {
    if (state.endsAt === null || state.phase === 'over' || state.phase === 'unreachable' || state.phase === 'asking') return;
    const left = state.endsAt - Date.now();
    if (left <= 0) {
      find();
      return;
    }
    const phase = left <= WARNED ? 'warning' : 'on';
    if (phase !== state.phase) set({ phase });
    waitFor(phase === 'warning' ? left : left - WARNED, look);
  };

  const learn = (endsAt, isLongest) => {
    state = { endsAt, isLongest, phase: 'on', lost: (COVERED.includes(state.phase) && lost) || state.lost };
    lost = null;
    look();
    set({});
  };

  /** One answer of the server: its status, or null for none. A good one is told to the other tabs */
  const hear = async (method) => {
    let answer;
    try {
      answer = await ask(ADDRESS, { method, credentials: 'same-origin', cache: 'no-store', headers: csrfHeader(method) });
    } catch {
      return null;
    }
    const said = answer.ok ? await answer.json().catch(() => null) : null;
    if (answer.ok && !Number.isFinite(said?.endsIn)) return null;
    if (said) {
      const endsAt = Date.now() + said.endsIn * 1000;
      try {
        window.localStorage.setItem(ENDS_KEY, JSON.stringify({ endsAt, isLongest: said.isLongest }));
      } catch {
        // Storage refused: every tab asks for itself when its time is over
      }
      if (state.phase !== 'none') learn(endsAt, said.isLongest);
    }
    return answer.status;
  };

  /** The time is over, by this clock. Only the server says whether the sign-in is */
  const find = () => {
    question ??= (async () => {
      if (state.phase !== 'unreachable') set({ phase: 'asking' });
      const status = await hear('GET');
      if (state.phase === 'none') return; // stopped meanwhile
      if (status === 401) set({ phase: 'over' });
      else if (status === 403) loadAgain(); // switched off: as everywhere
      else if (status !== 200) {
        set({ phase: 'unreachable' });
        waitFor(ASKED_AGAIN, find);
      }
    })().finally(() => { question = null; });
    return question;
  };

  /** Over, and perhaps they signed in again, in another window: the page goes on only for the same person in the same place */
  const findBack = () => {
    question ??= (async () => {
      const answer = await ask('/api/user', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
      const person = answer?.ok ? await answer.json().catch(() => null) : null;
      const isTheirs = person && isShown(person);
      if (isTheirs === false || answer?.status === 403) loadAgain();
      else if (isTheirs ? await hear('GET') !== 200 : answer?.status !== 401) waitFor(ASKED_AGAIN, lookAgain);
    })().finally(() => { question = null; });
    return question;
  };

  const onFailure = ({ isChange, status }) => {
    if (state.phase === 'none') return;
    const isCovered = COVERED.includes(state.phase);
    if (isChange && (isCovered || status === 401)) lost = status === null || status >= 500 ? lost ?? 'unknown' : 'refused';
    // Refused, before this clock or the next use found out: on another device, or by new times
    if (status === 401 && !isCovered) question ??= hear('GET').then((now) => { if (now === 401) set({ phase: 'over' }); }).finally(() => { question = null; });
  };

  const lookAgain = () => {
    if (state.phase === 'over') return findBack();
    if (state.phase === 'unreachable') return find();
    return look();
  };

  return {
    now: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Somebody is shown: asks how long they have. No answer: asked again at their first use */
    start: () => { if (state.phase === 'none') { set({ phase: 'on' }); hear('GET'); } },
    stop: () => {
      clearTimeout(timer);
      set(NONE);
    },
    /** After a change of the times */
    refresh: () => hear('GET'),
    /** The app is in use. Resolves only when the server has noted it. It can have ended earlier than it was said: on every device, or by new times */
    use: async () => {
      const status = await hear('POST');
      if (status === 401) set({ phase: 'over' });
      if (status !== 200) throw new Error('not noted');
    },
    /** Whether the page waits for its person to sign in again, or for the server to say so */
    isHeld: () => COVERED.includes(state.phase) || (state.endsAt !== null && Date.now() >= state.endsAt),
    /** They have read that a change failed */
    read: () => set({ lost: null }),
    listen: () => {
      hearFetch();
      window.addEventListener(FAILED, ({ detail }) => onFailure(detail));
      window.addEventListener('storage', ({ key, newValue }) => {
        if (key !== ENDS_KEY || !newValue || state.phase === 'none') return;
        if (state.phase === 'over') {
          findBack();
          return;
        }
        const { endsAt, isLongest } = JSON.parse(newValue);
        learn(endsAt, isLongest);
      });
      window.addEventListener('focus', lookAgain);
      window.document.addEventListener('visibilitychange', () => { if (window.document.visibilityState === 'visible') lookAgain(); });
    }
  };
}
