// Tells the server that somebody is using the app: they click, type, scroll or move the mouse. Without that, a sign-in
// ends after a while (lib/auth/signIns.js has the rules). What a page asks by itself says nothing about anybody being there.

export const SIGNS_OF_USE = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
/** Told at most this often, and after no answer again after a moment, in milliseconds */
export const TOLD = { every: 2 * 60 * 1000, againAfter: 10 * 1000 };

/**
 * @param {Object} options
 * @param {() => boolean} options.isCounted - Whether use counts now: somebody is signed in, and no window about it is open
 * @param {() => Promise} options.tell
 * @returns {() => void} Stops it
 */
export function noteUse({ isCounted, tell }) {
  let next = 0;
  const onUse = ({ isTrusted }) => {
    const now = Date.now();
    if (!isTrusted || now < next || !isCounted()) return;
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
