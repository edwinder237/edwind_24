// What this browser holds about one person in one organisation is dropped once that changes.
//
// - In this tab: when the signed-in person, their organisation or their sub-organisation in the user store
//   changes, the shared caches are emptied and the tab loads again, as a switch does: a list on screen that
//   was drawn from the cache would otherwise not ask again. Nobody signed in any more: the caches are emptied,
//   and the sign-in takes over as today. The same person asked for again (a token refresh, a quiet refresh
//   after a change) changes nothing, and neither does a first organisation (sign-in, onboarding).
// - In another tab: a tab that switches organisation or signs out leaves a mark in local storage. Every other
//   open tab then asks the server who is signed in. Only where that answer differs from what the tab shows
//   (another person, another organisation, nobody) does the tab load again, as the switching tab itself does.
//   A tab where nothing changed keeps everything, typed text included. A tab never leaves the mark in answer
//   to one, so two tabs can't set each other off. A change that leaves no mark is found when the tab comes back
//   into view; with no answer, the tab asks again after a moment, a few times.
import { projectApi } from './api/projectApi';
import { notificationApi } from './api/notificationApi';

export const CHANGED_KEY = 'edwind:session-changed';
// Left by the signed-out page: the next sign-in in this browser tells the other tabs, as a sign-out does
export const SIGNED_OUT_KEY = 'edwind:signed-out';

// Who and where, as far as what is cached depends on it. Nothing else of the person counts.
export const whoAndWhere = (person) =>
  person?.id ? [person.id, person.organizationId ?? '', person.sub_organizationId ?? ''].join('|') : null;

/** The server could not reach its database: it answers who is signed in, but not their organisation */
export const isHalfAnswer = (person) => person?.dbUnavailable === true;

// Where the person had no sub-organisation yet, nothing of an organisation was asked for
const inAnOrganisation = (identity) => Boolean(identity && !identity.endsWith('|'));

const loadThisTabAgain = () => {
  if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') window.location.reload();
};

export const emptyTheCaches = (dispatch) => {
  dispatch(projectApi.util.resetApiState());
  dispatch(notificationApi.util.resetApiState());
};

// Only the answers about the signed-in person count, and only from one place (/api/user): the profile
// answer merged into the store names the sub-organisation its own way, and must never look like a switch.
const SIGNED_IN = 'user/fetchUser/fulfilled';
const NOBODY = new Set(['user/fetchUser/rejected', 'user/logout/fulfilled', 'user/logout/rejected', 'user/clearUser']);

export function createSessionWatch({ loadAgain = loadThisTabAgain } = {}) {
  let shown = null;
  const middleware = (api) => (next) => (action) => {
    const result = next(action);
    let now;
    // Without its database the server answers who, but not where: that says nothing about a change
    if (action?.type === SIGNED_IN && isHalfAnswer(action.payload)) return result;
    // No answer is not a sign-out: whoever is shown stays
    if (action?.type === 'user/fetchUser/rejected' && action.payload?.unanswered) return result;
    if (action?.type === SIGNED_IN) now = whoAndWhere(action.payload);
    else if (NOBODY.has(action?.type)) now = null;
    else return result;
    if (now === shown) return result;
    const before = shown;
    shown = now;
    // The first person in this tab after a sign-out in this browser: the other tabs check who they show
    if (before === null && now !== null) tellOtherTabsOfSignIn();
    // Signing in where nobody was, or a first organisation: nothing cached belongs to anybody else
    if (!inAnOrganisation(before)) return result;
    emptyTheCaches(api.dispatch);
    if (now !== null) loadAgain();
    return result;
  };
  return { middleware, shown: () => shown };
}

// Called by a tab that has just switched organisation or signed out, before it loads again
export function tellOtherTabs({ signedOut = false } = {}) {
  try {
    window.localStorage.setItem(CHANGED_KEY, `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    if (signedOut) window.localStorage.setItem(SIGNED_OUT_KEY, '1');
  } catch (e) {
    // Storage refused (private mode, full): the other tabs find out at their next answer, as before
  }
}

function tellOtherTabsOfSignIn() {
  try {
    if (typeof window === 'undefined' || !window.localStorage?.getItem(SIGNED_OUT_KEY)) return;
    window.localStorage.removeItem(SIGNED_OUT_KEY);
    tellOtherTabs();
  } catch (e) {
    // Storage refused: the other tabs find out when they are next looked at or used
  }
}

/**
 * When a tab that has become visible asks again at most, how long it waits to ask again after no answer, and
 * how often at most, while its last question had no answer, it asks again when it is looked at or used: first
 * after 10 seconds, then twice as long after each question without an answer, up to once a minute
 */
export const ASKING = { visibleAtMostEvery: 30000, againAfterNoAnswer: [2000, 5000, 15000], whenUsedAtMostEvery: 10000, whenUsedAtLeastEvery: 60000 };

export function listenToOtherTabs(shownHere, { isHeld = () => false, ask = (url, init) => window.fetch(url, init), loadAgain = loadThisTabAgain, wait = (ms, then) => setTimeout(then, ms) } = {}) {
  let asking = null;
  let markedWhileAsking = false;
  let lastAsked = 0;
  let noAnswers = 0;
  let lastWasNoAnswer = false;
  let usedPause = ASKING.whenUsedAtMostEvery;
  let askedBecauseUsed = false;
  const check = () => {
    // A mark that arrives while asking is answered by one more question once this one is back
    if (asking) {
      markedWhileAsking = true;
      return asking;
    }
    lastAsked = Date.now();
    asking = (async () => {
      const shown = shownHere();
      if (!shown) return 'nobody shown';
      let answer;
      try {
        answer = await ask('/api/user', { credentials: 'same-origin', cache: 'no-store' });
      } catch (e) {
        return 'no answer';
      }
      if (answer.status === 401 || answer.status === 403) {
        // Held: the time of this sign-in is over, and a window over the page asks to sign in again (utils/signInTime.js)
        if (answer.status === 403 || !isHeld()) loadAgain();
        return 'signed out';
      }
      if (!answer.ok) return 'no answer';
      const person = await answer.json().catch(() => null);
      // Only a person is an answer: a page of the host in place of one, or one without its database, is not
      if (!person || typeof person !== 'object' || !person.id || isHalfAnswer(person)) return 'no answer';
      if (whoAndWhere(person) !== shown) {
        loadAgain();
        return 'changed';
      }
      return 'unchanged';
    })().then((outcome) => {
      // The service stays away: each question asked because the tab was used, and left without an answer,
      // doubles the pause before the next one. The automatic tries after a mark don't count; an answer resets it.
      const fromUse = askedBecauseUsed;
      askedBecauseUsed = false;
      lastWasNoAnswer = outcome === 'no answer';
      if (!lastWasNoAnswer) usedPause = ASKING.whenUsedAtMostEvery;
      else if (fromUse) usedPause = Math.min(usedPause * 2, ASKING.whenUsedAtLeastEvery);
      // No answer: asked again after a moment, a few times, then at the next mark, visit or use
      if (outcome === 'no answer' && noAnswers < ASKING.againAfterNoAnswer.length) {
        wait(ASKING.againAfterNoAnswer[noAnswers++], check);
      } else if (outcome !== 'no answer') {
        noAnswers = 0;
      }
      return outcome;
    }).finally(() => {
      asking = null;
      if (markedWhileAsking) {
        markedWhileAsking = false;
        check();
      }
    });
    return asking;
  };
  const onStorage = (event) => {
    // null: local storage was cleared, as the signed-out page does
    if (event.key === CHANGED_KEY || event.key === null) check();
  };
  // A change that leaves no mark (another person signed in elsewhere, onboarding, an account switched off):
  // a tab that comes back into view asks, not more than once in a while
  const onVisible = () => {
    if (window.document?.visibilityState === 'visible' && Date.now() - lastAsked >= ASKING.visibleAtMostEvery) check();
  };
  // While the last question had no answer (a shared computer: somebody may have signed in since), the tab
  // asks again when it is looked at or used, one question at a time, with a pause between
  const onUsed = () => {
    if (lastWasNoAnswer && !asking && Date.now() - lastAsked >= usedPause) {
      askedBecauseUsed = true;
      check();
    }
  };
  const USED = ['focus', 'pointerdown', 'keydown'];
  window.addEventListener('storage', onStorage);
  window.document?.addEventListener?.('visibilitychange', onVisible);
  USED.forEach((type) => window.addEventListener(type, onUsed, true));
  return {
    check,
    stop: () => {
      window.removeEventListener('storage', onStorage);
      window.document?.removeEventListener?.('visibilitychange', onVisible);
      USED.forEach((type) => window.removeEventListener(type, onUsed, true));
    }
  };
}
