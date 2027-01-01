// Run with: node --test tests/unit/reasonOnScreen.test.mjs
// When the server refuses something, the screen shows its reason. When the server fails, or there is no connection,
// the screen's own general text stays. The real store runs here; only the network is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

const REASON = 'The end must be after the start.';
const REFUSED = { status: 400, data: { error: REASON, message: REASON, code: 'VALIDATION_ERROR' } };
const FAILED = { status: 500, data: { error: 'Internal server error', code: 'INTERNAL_ERROR' } };
let answer;
const throughAxios = async (config) => {
  const response = { ...answer, statusText: '', headers: {}, config, request: {} };
  throw Object.assign(new Error(`Request failed with status code ${answer.status}`), { config, response: answer.status ? response : undefined });
};

test('the reason of a refusal reaches the screen', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { default: axios } = await load('utils/axios.js');
  axios.defaults.adapter = throughAxios;
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const { openSnackbar } = await load('store/reducers/snackbar.js');
  const { addKeyHighlight } = await load('store/commands/dailyNotesCommands.js');
  const { getSingleTrainingRecipient } = await load('store/reducers/trainingRecipients.js');
  globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
  globalThis.fetch = async () => { if (!answer.status) throw new TypeError('fetch failed'); return Response.json(answer.data, { status: answer.status }); };
  t.after(() => store.dispatch(projectApi.util.resetApiState()));
  (await load('store/api/likeTheAppsAxios.js')).retries.waits = [0, 0]; // a failed read is asked twice more
  const shown = () => store.getState().snackbar.message;

  // Every change that a screen makes through a command. The commands of the calendar's view and attendanceCommands.js
  // are not in it: they ask the server nothing, or no screen uses them. Of the others:
  const NOT = [
    'importParticipants', // says what became of each person
    'clearProgressCache', // nobody asked for it, and it stays silent
    'addInstructor', 'removeInstructor', 'updateProjectTopics', 'updateProjectCurriculums' // ask nothing yet, no screen uses them
  ];
  await t.test('whatever is changed: the server\'s reason, or the command\'s own general text', async () => {
    const one = { id: 1, title: 'Made up', groupName: 'Made up', enrolleeId: 3 };
    const all = {
      projectId: 7, eventId: 1, groupId: 2, participantId: 3, scoreId: 4, curriculumId: 5, trainingRecipientId: 6, instructorId: 8, checklistItemId: 9, date: '2027-01-04',
      fromGroupId: 2, toGroupId: 4, fromEventId: 1, toEventId: 2, participantIds: ['3'], groupIds: [2], curriculumIds: [5], topicIds: [6], participants: [one], events: [one],
      event: one, eventData: one, group: one, groupData: one, participantData: one, participant: one, instructor: one, newParticipant: one, updates: { title: 'Made up' }, scoreData: {}, highlight: 'Made up', highlights: ['Made up'], note: 'Made up', notes: 'Made up', challenge: 'Made up'
    };
    const names = ['event', 'checklist', 'group', 'participant', 'assessment', 'settings', 'project'];
    const tried = [];
    for (const name of names) {
      const { [`${name}Commands`]: commands } = await load(`store/commands/${name}Commands.js`);
      for (const [command, change] of Object.entries(commands)) {
        if (NOT.includes(command)) continue;
        const said = [];
        for (const now of [REFUSED, FAILED, {}]) {
          answer = now;
          store.dispatch(openSnackbar({ open: false, message: 'nothing' }));
          const result = await store.dispatch(change(all));
          assert.ok(result.error, `${command}: not saved`);
          said.push(shown());
        }
        assert.equal(said[0], REASON, command);
        assert.match(said[1], /^Failed to /, command);
        assert.equal(said[2], said[1], command);
        tried.push(command);
      }
    }
    assert.ok(tried.length > 35, `${tried.length} commands`);
  });

  await t.test('of a daily note', async () => {
    for (const [now, note] of [[REFUSED, REASON], [FAILED, 'Failed to add key highlight'], [{}, 'Failed to add key highlight']]) {
      answer = now;
      await store.dispatch(addKeyHighlight({ projectId: 7, date: '2027-01-04', highlight: 'Made up' }));
      assert.equal(shown(), note);
    }
  });

  await t.test('a training recipient that could not be read is only "denied" when the server says so', async () => {
    t.mock.method(globalThis, 'setTimeout', (work) => setImmediate(work)); // a failed read is asked twice more, after seconds
    const notThere = { status: 404, data: { error: 'Training recipient not found', message: 'Training recipient not found', code: 'NOT_FOUND' } };
    const general = 'Failed to fetch training recipient details';
    for (const [now, isDenied, error] of [[notThere, true, 'Training recipient not found'], [FAILED, false, general], [{}, false, general], [REFUSED, false, REASON]]) {
      answer = now;
      await assert.rejects(async () => store.dispatch(getSingleTrainingRecipient(5)));
      const { singleDenied, singleLoading, error: kept } = store.getState().trainingRecipients;
      assert.deepEqual([singleDenied, singleLoading, kept], [isDenied, false, error]);
    }
  });
});

// The app's axios rejects with the answer itself, so nothing is ever found in error.response. These still look there:
// most are used by no screen. The list only gets shorter
const STILL = [
  'src/components/RoleAssignmentManager.js', 'src/sections/apps/courses/components/AuditHistory/AuditHistoryPanel.js',
  'src/sections/apps/profiles/user/TabPassword.js',
  'src/sections/apps/project-manager/Poject-page/Participants/components/ParticipantsTable/SingleParticipantForm.js',
  'src/store/commands/dailyNotesCommands.js', 'src/store/entities/eventsSlice.js', 'src/store/entities/groupsSlice.js', 'src/store/entities/participantsSlice.js',
  'src/store/reducers/calendar.js', 'src/store/reducers/events.js', 'src/store/reducers/projects.js', 'src/store/reducers/topics.js'
];

test('no other screen looks for the reason where it never is', () => {
  const root = new URL('../../', import.meta.url).pathname;
  const files = globSync('src/**/*.js', { cwd: root }).filter((file) => !/^src\/(pages\/api|lib)\/|^src\/utils\/(axios|refusalText)\.js$/.test(file));
  const looking = files.filter((file) => /\b(err|error|e)\??\.response\b/.test(readFileSync(root + file, 'utf8')));
  assert.deepEqual(looking.sort(), [...STILL].sort());
});
