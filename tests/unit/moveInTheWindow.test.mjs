// Run with: node --test tests/unit/moveInTheWindow.test.mjs
// "Move to this session" in the window that adds people to a session, and the notice after a move. The move is made
// by the route that leaves recorded attendance where it is (tests/unit/sessionFields.test.mjs), never by taking
// somebody off a session first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

const asked = [];
let refuse = null; // while set, the server refuses to move this person
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const name = new URL(request.url).pathname.split('/').pop();
  const { participantId, participants, fromEventId, toEventId, eventId, groups } = await request.clone().json();
  asked.push([name, participantId ?? participants.map(({ id }) => id), fromEventId ?? groups, toEventId ?? eventId]);
  if (participantId && participantId === refuse) return Response.json({ error: 'Event not found' }, { status: 404 });
  return Response.json({ success: true, data: {}, message: `The server's own words about ${participantId}` });
};

// The smallest document React can work in
const node = (props) => ({ childNodes: [], style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, ...props });
const document = node({ nodeType: 9, nodeName: '#document', activeElement: null });

test('moving people in the window', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { useAddParticipantsDialogRTK } = await load('sections/apps/project-manager/Poject-page/Agenda-tab/features/participants/hooks/useAddParticipantsDialogRTK.js');
  const { moveParticipantBetweenEvents } = await load('store/commands/eventCommands.js');
  Object.assign(globalThis, { window: globalThis, document, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true });
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { Provider } = require('react-redux');
  const { act } = React;
  const notice = () => { const { message, alert } = store.getState().snackbar; return [message, alert.color]; };

  let dialog;
  const Window = () => { dialog = useAddParticipantsDialogRTK({ id: 3 }, { id: 7 }); return null; };
  const root = createRoot(node({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document }));
  await act(async () => { root.render(React.createElement(Provider, { store }, React.createElement(Window))); });
  t.after(() => act(async () => root.unmount()));

  // Ann is on two sessions of the course, Ben on one, Cas on none
  const [ann, ben, cas] = [{ id: 71 }, { id: 72 }, { id: 73 }];
  const sessions = [{ id: 1, event_attendees: [{ enrolleeId: 71 }, { enrolleeId: 72 }] }, { id: 2, event_attendees: [{ enrolleeId: 71 }] }];
  const apply = async (action) => {
    asked.length = 0;
    await act(async () => { dialog.openDialog(); dialog.selectAllParticipants([ann, ben, cas]); });
    await act(async () => { await dialog.applySelections(action, [ann, ben], sessions); });
    return [asked.slice(), dialog.isOpen, dialog.selectedParticipants.length, dialog.isLoading];
  };
  const ADD = ['addEventParticipantsAndGroups', [71, 72, 73], [], 3];
  const MOVE = 'move-participant-between-events';

  assert.deepEqual(await apply('add'), [[ADD], false, 0, false]);
  assert.deepEqual(await apply('move'), [[[MOVE, 71, 1, 3], [MOVE, 71, 2, 3], [MOVE, 72, 1, 3], ADD], false, 0, false]);
  assert.deepEqual(notice(), ['3 participants/groups added to event successfully', 'success']);

  // The server says no: nobody is added all the same, the reason is on the screen and the window stays as it was
  refuse = 72;
  assert.deepEqual(await apply('move'), [[[MOVE, 71, 1, 3], [MOVE, 71, 2, 3], [MOVE, 72, 1, 3]], true, 3, false]);
  assert.deepEqual(notice(), ['Event not found', 'error']);

  // One person, from the list of a session: what the server says about it
  await store.dispatch(moveParticipantBetweenEvents({ participantId: 71, fromEventId: 1, toEventId: 2, projectId: 7 }));
  assert.deepEqual(notice(), ["The server's own words about 71", 'success']);
});
