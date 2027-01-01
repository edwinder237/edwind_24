// Tells the server that somebody is using the app: they click, type, scroll or move the mouse. Without that, a sign-in
// ends after a while (lib/auth/signIns.js has the rules). What a page asks by itself says nothing about anybody being there.

export const SIGNS_OF_USE = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
/** Told at most this often, and after no answer again after a moment, in milliseconds */
export const TOLD = { every: 2 * 60 * 1000, againAfter: 10 * 1000 };

/** Somebody is still there this long after their last use, in milliseconds */
export const THERE = 5 * 60 * 1000;
let usedAt = 0;
const waiting = new Set(); // what asks again once somebody is back

/**
 * @param {Object} options
 * @param {() => boolean} options.isCounted - Whether use counts now: somebody is signed in, and no window about it is open
 * @param {() => Promise} options.tell
 * @returns {() => void} Stops it
 */
export function noteUse({ isCounted, tell }) {
  let next = 0;
  const onUse = ({ isTrusted }) => {
    if (!isTrusted || !isCounted()) return;
    const now = Date.now();
    usedAt = now;
    for (const goOn of [...waiting]) goOn(); // a copy: in a hidden tab each one puts itself back in
    if (now < next) return;
    next = now + TOLD.every;
    tell().catch(() => {
      next = now + TOLD.againAfter;
    });
  };
  const options = { capture: true, passive: true };
  for (const name of SIGNS_OF_USE) window.addEventListener(name, onUse, options);
  return () => {
    for (const name of SIGNS_OF_USE) window.removeEventListener(name, onUse, options);
  };
}

/**
 * For what a page asks again and again by itself: only while somebody is there. In a tab that isn't shown, or that
 * nobody has used for a while, it waits: the database sleeps when nobody asks. For somebody who comes back it asks at
 * once if the last time was too long ago, and then goes on.
 *
 * @param {() => void} ask - Not called now, only from the next time on
 * @param {number} [every] - In milliseconds
 * @returns {() => void} Stops it
 */
export function askWhileThere(ask, every = THERE) {
  let askedAt = Date.now();
  let timer = null;
  const isShown = () => window.document.visibilityState === 'visible';
  const goOn = () => {
    clearTimeout(timer);
    waiting.delete(goOn);
    const now = Date.now();
    if (!isShown() || now - usedAt >= THERE) {
      waiting.add(goOn);
      return;
    }
    if (now - askedAt >= every) {
      askedAt = now;
      ask();
    }
    timer = setTimeout(goOn, askedAt + every - now);
  };
  // To open a page, and to come back to its tab, is use too, though not for the sign-in
  const onShown = () => {
    if (!isShown()) return;
    usedAt = Date.now();
    goOn();
  };
  usedAt = Date.now();
  goOn();
  window.document.addEventListener('visibilitychange', onShown);
  return () => {
    clearTimeout(timer);
    waiting.delete(goOn);
    window.document.removeEventListener('visibilitychange', onShown);
  };
}
