// Takes the calendar's own icon font out of the page. It is written into the calendar's style as a data: address, which the
// page's policy refuses, and the browser said so in the console on every page that loads the agenda. Nobody misses it: the
// calendar's toolbar is never shown, and the X of its "+2 more" window is drawn (moreWindow.js).
// The calendar writes its style when its code loads, so this is imported after it (views/calendar/index.js)
const sheet = typeof document === 'undefined' ? null : document.querySelector('style[data-fullcalendar]')?.sheet;
for (let at = (sheet?.cssRules.length ?? 0) - 1; at >= 0; at -= 1) {
  if (sheet.cssRules[at].cssText.startsWith('@font-face')) sheet.deleteRule(at);
}
