// A browser older than the ones the app is built for (Safari 16.4, Chrome, Edge and Firefox 111) would show an empty
// page: the app's own code doesn't run there. The page shell (pages/_document.js) carries one plain sentence, hidden,
// and this small script, written for old browsers too, shows it. It asks by feature, never by the browser's name:
// - something the built code counts on is missing (the newest of them came with Safari 16.4: static blocks in classes),
// - or one of the app's script files can't be read by the browser before the app has started.

export const TOO_OLD_ID = 'browser-too-old';

export const TOO_OLD_SENTENCE =
  'This browser is too old for edbahn. Please update it (Safari 16.4, Chrome, Edge or Firefox 111, or newer) and open this page again.';

export const TOO_OLD_CHECK = `(function () {
  var box = document.getElementById('${TOO_OLD_ID}');
  function show() { if (box) box.hidden = false; }
  var ok = false;
  try {
    ok = typeof Object.hasOwn === 'function' && typeof Array.prototype.findLast === 'function' &&
      typeof Array.prototype.at === 'function' && typeof structuredClone === 'function' &&
      !!(window.CSS && CSS.supports) && new Function('class A { static { A.b = 1; } } return A.b === 1;')();
  } catch (e) { ok = false; }
  if (!ok) { show(); return; }
  window.addEventListener('error', function (event) {
    var file = (event && event.filename) || '';
    if (!window.next && file.indexOf('/_next/') !== -1 && /SyntaxError/.test(String(event.message || event.error))) show();
  }, true);
})();`;
