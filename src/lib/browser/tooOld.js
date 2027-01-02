// A browser older than the ones the app is built for (Safari 16.4, Chrome, Edge and Firefox 111) would show an empty
// page: the app's own code doesn't run there. The page shell (pages/_document.js) carries one plain sentence, hidden,
// and this small script, written for old browsers too, shows it when a feature is missing. By feature, never by the
// browser's name, and without eval: the page policy may one day rightly forbid it, and the check must not then tell
// every visitor that their browser is too old. Nothing else shows it: a script file that didn't arrive whole is a bad
// connection, not an old browser.
// Where the line falls (MDN's browser-compat-data 8.1.14): import maps came with Safari 16.4, Firefox 108 and
// Chrome 89, HTMLScriptElement.supports with Safari 16, Firefox 94 and Chrome 96, structuredClone with Chrome 98.
// So the sentence shows below Safari 16.4, Firefox 108 and Chrome or Edge 98.

export const TOO_OLD_ID = 'browser-too-old';

export const TOO_OLD_SENTENCE = 'This browser is too old for EDWIND. Please update it, or open EDWIND in another browser.';

export const TOO_OLD_CHECK = `(function () {
  var ok = false;
  try {
    ok = typeof HTMLScriptElement !== 'undefined' && typeof HTMLScriptElement.supports === 'function' &&
      HTMLScriptElement.supports('importmap') === true &&
      typeof Object.hasOwn === 'function' && typeof Array.prototype.findLast === 'function' &&
      typeof Array.prototype.at === 'function' && typeof structuredClone === 'function';
  } catch (e) { ok = false; }
  if (!ok) { var box = document.getElementById('${TOO_OLD_ID}'); if (box) box.hidden = false; }
})();`;
