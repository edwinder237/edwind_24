// Draws a screen of the app in a test, with React itself and without a browser. MUI's parts are stand-ins: they show
// nothing, and a test reads what each was given (its value, its onClick). Parts that hold others show those.
// usage: const { act, drawInApp, shown, press } = require('../helpers/drawnScreen.cjs');
const load = require('./appModules.cjs');

// The smallest browser React and a page can work in
const nothing = () => {};
const node = (props) => ({
  childNodes: [], style: {}, addEventListener: nothing, removeEventListener: nothing, setAttribute: nothing, removeAttribute: nothing,
  appendChild: nothing, insertBefore: nothing, removeChild: nothing, querySelector: () => null, ...props
});
const element = () => node({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document, sheet: { cssRules: [], insertRule: nothing } });
const document = node({
  nodeType: 9, nodeName: '#document', activeElement: null,
  createElement: element, createElementNS: element, createTextNode: (text) => node({ nodeType: 3, nodeValue: text }),
  // Next.js 16 reads the page's deployment id from here when its client code loads
  documentElement: node({ nodeType: 1, nodeName: 'HTML', dataset: {} })
});
document.head = element();
const wait = setTimeout;
const location = new URL('http://made-up.test/');
Object.assign(globalThis, {
  window: globalThis, document, location, history: { pushState: nothing }, addEventListener: nothing, removeEventListener: nothing, dispatchEvent: nothing, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true,
  // The data cache keeps an answer for five minutes: a finished test doesn't wait for that
  setTimeout: (then, ms, ...rest) => { const timer = wait(then, ms, ...rest); return ms >= 60000 ? timer.unref() : timer; },
  Request: class extends Request { constructor(address, init) { super(new URL(address, location), init); } }
});

require('regenerator-runtime/runtime'); // as in _app.js
const React = require('react');
const { createRoot } = require('react-dom/client');
const { act } = React;

const HOLDS_OTHERS = new Set(['Container', 'Box', 'Fade', 'Collapse', 'Moving', 'Stepper', 'Step', 'StepContent', 'Stack', 'Grid', 'Card', 'CardContent', 'CardHeader', 'Paper', 'Dialog', 'DialogContent', 'DialogActions', 'MainCard', 'Table', 'TableContainer', 'TableHead', 'TableBody', 'TableRow', 'TableCell', 'List', 'ListItemButton', 'Menu']);
/** Far more than a screen needs to come to rest */
const TOO_MANY = 10000;

const onScreen = new Map();
let draws = 0;
const standIn = (name) => {
  const Part = React.forwardRef((props, _ref) => {
    const own = React.useId();
    draws += 1;
    if (draws > TOO_MANY) throw new Error(`The screen is drawn without end (${name})`);
    React.useLayoutEffect(() => {
      onScreen.set(own, { name, props });
      return () => onScreen.delete(own);
    });
    return HOLDS_OTHERS.has(name) && props.open !== false && props.in !== false ? props.children : null;
  });
  Part.displayName = name;
  return Part;
};

/** Every name that a package exports is a stand-in, but for the ones given here */
const replace = (name, own = {}) => {
  const file = require.resolve(name);
  const parts = {};
  require.cache[file] = { id: file, filename: file, loaded: true, exports: new Proxy(own, { get: (_, key) => own[key] ?? (parts[key] ??= standIn(key)) }) };
};
const styles = require('@mui/material/styles');
const { alpha } = styles;
// With the one shade that the app's own theme adds and its screens count with
const theme = styles.createTheme({ palette: { primary: { main: '#1976d2', lighter: '#e3f2fd' } } });
/** styled(Button)(…) is the Button: a test doesn't look at styles */
const styled = (Part) => () => Part;
replace('@mui/material', { alpha, createFilterOptions: () => (options) => options, useTheme: () => theme, useMediaQuery: () => false });
replace('@mui/material/styles', { ...styles, styled, useTheme: () => theme });
replace('@mui/icons-material');
replace('@ant-design/icons');
const Moving = standIn('Moving');
replace('framer-motion', { motion: new Proxy({}, { get: () => Moving }), AnimatePresence: Moving });
replace('@fullcalendar/react', { __esModule: true, default: standIn('FullCalendar') });
replace('../../src/components/MainCard.js', { __esModule: true, default: standIn('MainCard') });
replace('../../src/components/Loader.js', { __esModule: true, default: standIn('Loader') });
replace('../../src/layout/index.js'); // the frame around a page
replace('../../src/components/third-party/ReactTable.js'); // what stands around a table: sorting, pages, export

/** What the parts of this name on the screen were given, in the order in which they came */
const shown = (name) => [...onScreen.values()].filter((part) => part.name === name).map(({ props }) => props);

const wordsOf = (children) => React.Children.toArray(children).filter((child) => /string|number/.test(typeof child)).join('');
const press = (words) => act(async () => {
  const buttons = shown('Button').filter(({ children }) => wordsOf(children) === words);
  if (buttons.length !== 1) throw new Error(`${buttons.length} buttons "${words}"`);
  await buttons[0].onClick({});
});

/** Draws it, waits until it rests, and takes it away when the test is over */
async function drawScreen(t, screen) {
  draws = 0;
  const root = createRoot(element());
  t.after(() => act(async () => root.unmount()));
  await act(async () => { root.render(screen); });
}

const notDragging = () => ({ setup: nothing, teardown: nothing, connectDragSource: () => nothing, connectDragPreview: () => nothing, connectDropTarget: () => nothing });

/** The same for a page or a part that reads the address or the store, or that can be dragged. Gives the store */
async function drawInApp(t, file, query = {}, props = {}, address = {}) {
  const { RouterContext } = require('next/dist/shared/lib/router-context.shared-runtime');
  const { Provider } = require('react-redux');
  const { DndProvider } = require('react-dnd');
  const [{ store }, { default: Screen }] = [await load('store/index.js'), await load(file)];
  const router = { query, events: { on: nothing, off: nothing }, push: nothing, replace: nothing, ...address };
  await drawScreen(t, React.createElement(RouterContext.Provider, { value: router }, React.createElement(Provider, { store }, React.createElement(DndProvider, { backend: notDragging }, React.createElement(Screen, props)))));
  return store;
}

module.exports = { React, act, load, drawScreen, drawInApp, shown, press };
