/** The X of the "+2 more" window, drawn: the calendar takes it from a font of its own, which the page's security rule refuses */
const stroke = (angle) => `linear-gradient(${angle}deg, transparent calc(50% - 0.75px), currentColor calc(50% - 0.75px) calc(50% + 0.75px), transparent calc(50% + 0.75px))`;
export const closeMark = { content: '""', display: 'block', width: '0.6em', height: '0.6em', margin: '0.2em', background: `${stroke(45)}, ${stroke(-45)}` };

/**
 * Keeps the "+2 more" window inside the calendar. The calendar itself only keeps it on the screen, and measures it before
 * its sessions are drawn: on a Saturday and in the last week of a month a part of it was cut off.
 * @param {{ el: HTMLElement }} day - A day that was drawn. This window is one too
 */
export const keepInside = ({ el }) => {
  if (!el.classList.contains('fc-popover')) return;
  new ResizeObserver((_, sizes) => {
    if (!el.isConnected) { sizes.disconnect(); return; }
    const calendar = el.offsetParent;
    el.style.left = `${Math.max(0, Math.min(el.offsetLeft, calendar.clientWidth - el.offsetWidth))}px`;
    el.style.top = `${Math.max(0, Math.min(el.offsetTop, calendar.clientHeight - el.offsetHeight))}px`;
  }).observe(el);
};
