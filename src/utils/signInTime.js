// When the sign-in of this browser ends, and what the page says about it. The server decides (lib/auth/signIns.js):
// here are only its last answer, a timer, and the other tabs, which hear each answer.
//
//   none         nobody is signed in, or the server hasn't said yet
//   on           more than two minutes are left
//   warning      the last two minutes
//   asking       the time is over by this clock, the computer may have slept: the server is asked
//   unreachable  it didn't answer. That says nothing about the sign-in, so it is asked again: soon at first, then ever
//                more seldom, since many tabs can stand like this for hours. Soon again once somebody is at the page
//   over         the server says that it ended. What was typed stays on the page, until they have signed in again
//
// In the last three the page is covered, and only the server's word that its person is signed in uncovers it (`confirm`).
// What the page says meanwhile is covered too, so `lost` tells them afterwards that a change failed: 'refused', or
// 'unknown' when the server may have saved it all the same.
import { csrfHeader } from './csrfHeader.js';
import { SIGNS_OF_USE } from './signInUse.js';

/** In milliseconds */
export const WARNED = 2 * 60 * 1000;
/** After no answer it is asked again after this time, then after twice as long each time, up to the longest */
export const ASKED_AGAIN = 10 * 1000;
export const ASKED_AT_LEAST = 5 * 60 * 1000;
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
  let signIn = null; // whose times these are: the sign-in this page was opened with, or was confirmed for since
  let timer = null;
  let question = null;
  let isAsking = false;
  let askedAt = 0;
  let pause = ASKED_AGAIN; // before the next question, should this one have no answer
  let lost = null;
  const listeners = new Set();

  const set = (change) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const isCovered = () => COVERED.includes(state.phase);
  const waitFor = (ms, then) => {
    clearTimeout(timer);
    timer = setTimeout(then, Math.min(ms, LONGEST_TIMER));
  };

  /** What counts at this moment. Also called after a sleep, when a timer comes late */
  const look = () => {
    if (state.endsAt === null || isCovered()) return;
    const left = state.endsAt - Date.now();
    if (left <= 0) {
      confirm();
      return;
    }
    const phase = left <= WARNED ? 'warning' : 'on';
    if (phase !== state.phase) set({ phase });
    waitFor(phase === 'warning' ? left : left - WARNED, look);
  };

  /** To the other tabs, by one that isn't covered: covered ones would only wake each other */
  const tell = (said) => {
    try {
      window.localStorage.setItem(ENDS_KEY, JSON.stringify(said));
    } catch {
      // Storage refused: every tab asks for itself when its time is over
    }
  };

  const learn = (said) => {
    signIn = said.signIn;
    state = { endsAt: said.endsAt, isLongest: said.isLongest, phase: 'on', lost: (isCovered() && lost) || state.lost };
    lost = null;
    look();
    set({});
  };

  /** What the server says: its status, or null for none, and with a good one the times */
  const hear = async (method) => {
    let answer;
    try {
      answer = await ask(ADDRESS, { method, credentials: 'same-origin', cache: 'no-store', headers: csrfHeader(method) });
    } catch {
      return { status: null };
    }
    if (!answer.ok) return { status: answer.status };
    const body = await answer.json().catch(() => null);
    if (!Number.isFinite(body?.endsIn)) return { status: null };
    return { status: 200, said: { endsAt: Date.now() + body.endsIn * 1000, isLongest: body.isLongest, signIn: body.signIn } };
  };

  /** Times of the sign-in that this page is for count as they are. Those of another one, or for a covered page, only after asking who it is */
  const take = (said, isOwn = true) => {
    const isOurs = !isCovered() && said.signIn === signIn;
    if (isOwn && (isOurs || state.phase === 'none')) tell(said);
    if (state.phase === 'none') return;
    if (isOurs) learn(said);
    else confirm();
  };
  const end = () => { if (state.phase !== 'none') set({ phase: 'over' }); };

  /**
   * The only way out of a covered page: the server says that somebody is signed in, and that it is the person in the place
   * that the page shows. For anybody else the page loads again. Without an answer it stays covered and asks again
   */
  const confirm = () => {
    question ??= (async () => {
      askedAt = Date.now();
      if (!isCovered()) set({ phase: 'asking' });
      // The times first: should somebody else sign in between the two, the second one says so
      const { status, said } = await hear('GET');
      const answer = said && await ask('/api/user', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
      const person = answer?.ok ? await answer.json().catch(() => null) : null;
      const unanswered = pause;
      pause = ASKED_AGAIN;
      if (state.phase === 'none') return; // stopped meanwhile
      const isTheirs = person && isShown(person);
      if (isTheirs) {
        learn(said);
        tell(said);
      }
      else if (isTheirs === false || [status, answer?.status].includes(403)) loadAgain(); // or switched off: as everywhere
      else if ([status, answer?.status].includes(401)) end();
      else {
        if (state.phase !== 'over') set({ phase: 'unreachable' });
        waitFor(unanswered, confirm);
        pause = Math.min(unanswered * 2, ASKED_AT_LEAST);
      }
    })().finally(() => {
      question = null;
      look(); // the last seconds can be gone by now
    });
    return question;
  };

  /** Without covering the page, as long as the server doesn't say that the sign-in is over */
  const askQuietly = async (isFirst = false) => {
    if (isAsking) return;
    isAsking = true;
    const { status, said } = await hear('GET');
    isAsking = false;
    if (isFirst && signIn === null) signIn = said?.signIn ?? null; // the person was asked for a moment ago
    if (said) take(said);
    else if (status === 401) end();
  };

  const onFailure = ({ isChange, status }) => {
    if (state.phase === 'none') return;
    if (isChange && (isCovered() || status === 401)) lost = status === null || status >= 500 ? lost ?? 'unknown' : 'refused';
    // Refused, before this clock or the next use found out: on another device, or by new times
    if (status === 401 && !isCovered()) askQuietly();
  };

  /** Somebody is at the page: no long pauses any more */
  const lookAgain = () => {
    pause = ASKED_AGAIN;
    return isCovered() ? confirm() : look();
  };
  const onUse = () => { if (pause > ASKED_AGAIN && !question && Date.now() - askedAt >= ASKED_AGAIN) lookAgain(); };

  return {
    now: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Somebody is shown: asks how long they have. No answer: asked again at their first use */
    start: () => { if (state.phase === 'none') { set({ phase: 'on' }); askQuietly(true); } },
    stop: () => {
      clearTimeout(timer);
      signIn = null;
      lost = null;
      set(NONE);
    },
    /** After a change of the times. Where nobody is shown, it only tells the other tabs */
    refresh: () => askQuietly(),
    /** The app is in use. Resolves only when the server has noted it. It can have ended earlier than it was said: on every device, or by new times */
    use: async () => {
      const { status, said } = await hear('POST');
      if (said) take(said);
      else if (status === 401) end();
      if (status !== 200) throw new Error('not noted');
    },
    /** Whether the page waits for its person to sign in again, or for the server to say so */
    isHeld: () => isCovered() || (state.endsAt !== null && Date.now() >= state.endsAt),
    /** They have read that a change failed */
    read: () => set({ lost: null }),
    listen: () => {
      hearFetch();
      window.addEventListener(FAILED, ({ detail }) => onFailure(detail));
      window.addEventListener('storage', async ({ key, newValue }) => {
        if (key !== ENDS_KEY || !newValue) return;
        await question; // an answer on its way can be from before this
        take(JSON.parse(newValue), false);
      });
      window.addEventListener('focus', lookAgain);
      for (const name of SIGNS_OF_USE) window.addEventListener(name, onUse, { capture: true, passive: true });
      window.document.addEventListener('visibilitychange', () => { if (window.document.visibilityState === 'visible') lookAgain(); });
    }
  };
}
