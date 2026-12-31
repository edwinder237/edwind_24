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
//   to one, so two tabs can't set each other off.
import { projectApi } from './api/projectApi';
import { notificationApi } from './api/notificationApi';

export const CHANGED_KEY = 'edwind:session-changed';

// Who and where, as far as what is cached depends on it. Nothing else of the person counts.
export const whoAndWhere = (person) =>
  person?.id ? [person.id, person.organizationId ?? '', person.sub_organizationId ?? ''].join('|') : null;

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
    if (action?.type === SIGNED_IN) now = whoAndWhere(action.payload);
    else if (NOBODY.has(action?.type)) now = null;
    else return result;
    if (now === shown) return result;
    const before = shown;
    shown = now;
    // Signing in where nobody was, or a first organisation: nothing cached belongs to anybody else
    if (!inAnOrganisation(before)) return result;
    emptyTheCaches(api.dispatch);
    if (now !== null) loadAgain();
    return result;
  };
  return { middleware, shown: () => shown };
}

// Called by a tab that has just switched organisation or signed out, before it loads again
export function tellOtherTabs() {
  try {
    window.localStorage.setItem(CHANGED_KEY, `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  } catch (e) {
    // Storage refused (private mode, full): the other tabs find out at their next answer, as before
  }
}

export function listenToOtherTabs(shownHere, { ask = (url, init) => window.fetch(url, init), loadAgain = loadThisTabAgain } = {}) {
  let asking = null;
  let markedWhileAsking = false;
  const check = () => {
    // A mark that arrives while asking is answered by one more question once this one is back
    if (asking) {
      markedWhileAsking = true;
      return asking;
    }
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
        loadAgain();
        return 'signed out';
      }
      if (!answer.ok) return 'no answer';
      const now = whoAndWhere(await answer.json().catch(() => null));
      if (now && now !== shown) {
        loadAgain();
        return 'changed';
      }
      return 'unchanged';
    })().finally(() => {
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
  window.addEventListener('storage', onStorage);
  return { check, stop: () => window.removeEventListener('storage', onStorage) };
}
