// Run with: node --test tests/unit/moreWindow.test.mjs
// The "+2 more" window of the month stays inside the calendar, also when it grows: its sessions are drawn after the
// calendar has placed it. The window and the browser's measuring are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { closeMark, keepInside } from '../../src/sections/apps/project-manager/Poject-page/Agenda-tab/utils/moreWindow.js';

const watched = [];
globalThis.ResizeObserver = class {
  constructor(tell) { this.tell = () => tell([], this); }
  observe(el) { this.el = el; watched.push(this); }
  disconnect() { watched.splice(watched.indexOf(this), 1); }
};
const CALENDAR = { clientWidth: 1000, clientHeight: 600 };
const opened = (kind, { left, top, width, height }) => ({
  classList: { contains: (name) => name === kind }, isConnected: true, offsetParent: CALENDAR, offsetWidth: width, offsetHeight: height, style: { left: `${left}px`, top: `${top}px` },
  get offsetLeft() { return parseFloat(this.style.left); },
  get offsetTop() { return parseFloat(this.style.top); }
});
const at = ({ style }) => [style.left, style.top];

test('it is moved as far as it needs, and only then', () => {
  const window = opened('fc-popover', { left: 700, top: 300, width: 220, height: 100 });
  keepInside({ el: window });
  watched[0].tell();
  assert.deepEqual(at(window), ['700px', '300px'], 'it fits');

  Object.assign(window, { offsetWidth: 390, offsetHeight: 320 });
  watched[0].tell();
  assert.deepEqual(at(window), ['610px', '280px'], 'its sessions were drawn: it ends where the calendar ends');

  Object.assign(window, { offsetWidth: 1200, offsetHeight: 700 });
  watched[0].tell();
  assert.deepEqual(at(window), ['0px', '0px'], 'larger than the calendar: its beginning and its X can be seen');
});

test('a closed window is not watched any longer, and a plain day never', () => {
  watched[0].el.isConnected = false;
  watched[0].tell();
  keepInside({ el: opened('fc-daygrid-day', { left: 900, top: 0, width: 140, height: 100 }) });
  assert.deepEqual(watched, []);
});

test('its X needs no font', () => assert.equal(closeMark.content, '""'));
