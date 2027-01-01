// Draws a screen of the app in a test, with React itself and without a browser. MUI's parts are stand-ins: they show
// nothing, and a test reads what each was given (its value, its onClick). Parts that hold others show those.
// usage: const { act, drawScreen, shown, press } = require('../helpers/drawnScreen.cjs');
const load = require('./appModules.cjs');

// The smallest browser React and a page can work in
const nothing = () => {};
const node = (props) => ({
  childNodes: [], style: {}, addEventListener: nothing, removeEventListener: nothing, setAttribute: nothing, removeAttribute: nothing,
  appendChild: nothing, insertBefore: nothing, removeChild: nothing, ...props
});
const element = () => node({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document });
const document = node({
  nodeType: 9, nodeName: '#document', activeElement: null, querySelector: () => null,
  createElement: element, createElementNS: element, createTextNode: (text) => node({ nodeType: 3, nodeValue: text })
});
const location = new URL('http://made-up.test/');
Object.assign(globalThis, {
  window: globalThis, document, location, addEventListener: nothing, removeEventListener: nothing, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true,
  Request: class extends Request { constructor(address, init) { super(new URL(address, location), init); } }
});

require('regenerator-runtime/runtime'); // as in _app.js
const React = require('react');
const { createRoot } = require('react-dom/client');
const { act } = React;

const HOLDS_OTHERS = new Set(['Container', 'Box', 'Stack', 'Grid', 'Card', 'CardContent', 'CardHeader', 'Paper', 'Dialog', 'DialogContent', 'DialogActions', 'MainCard', 'Table', 'TableContainer', 'TableHead', 'TableBody', 'TableRow', 'List']);
/** Far more than a screen needs to come to rest */
const TOO_MANY = 1000;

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
    return HOLDS_OTHERS.has(name) && props.open !== false ? props.children : null;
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
const { alpha, createTheme } = require('@mui/material/styles');
const theme = createTheme();
replace('@mui/material', { alpha, createFilterOptions: () => (options) => options, useTheme: () => theme, useMediaQuery: () => false });
replace('@mui/icons-material');
replace('@ant-design/icons');
replace('../../src/components/MainCard.js', { __esModule: true, default: standIn('MainCard') });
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

module.exports = { React, act, load, drawScreen, shown, press };
