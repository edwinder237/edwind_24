// Run with: node --test tests/unit/changesRefreshTheirProject.test.mjs
// What a change refreshes. Project 7 is open and everything about it is on the screen; everything about
// project 2 was looked at before and is saved. Each change on the project page is made on the real store,
// and only the answers that show what it changed may be asked for again. Too narrow leaves something old
// on the screen, too wide asks the database for nothing: a change of the list below is a choice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

const asked = [];
let present = 0; // what the server has saved: how many people are marked present
let slow = null; // while set, an agenda waits for it before it is answered
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const url = new URL(request.url ?? request, 'http://made-up.test');
  const name = url.pathname.split('/').pop();
  const body = ['GET', undefined].includes(request.method) ? {} : await request.clone().json().catch(() => ({}));
  const id = Number(body.projectId ?? url.searchParams.get('projectId') ?? Number(url.searchParams.get('groupId')) / 10);
  asked.push(name);
  if (name === 'updateAttendanceStatus') present += 1;
  const answer = {
    fetchProjectSettings: () => ({ success: true, data: { project: { id }, settings: {} } }),
    fetchProjectAgenda: () => ({ success: true, data: { projectInfo: { id }, groups: [], events: [{ id: id * 100, present }], instructors: [] } }),
    fetchParticipantsDetails: () => [{ id: id * 10, participant: { id: 'person' } }],
    'fetch-group-curriculums': () => ({ success: true, group: { id: id * 10, project: { id } }, curriculums: [] }),
    'daily-training-notes': () => [],
    // Project 7 has an item that every person completes for themselves, project 2 has none
    'checklist-progress': () => [{ id: 1, participantOnly: id === 7 }]
  }[name]?.() ?? { success: true, data: {}, participant: { id: 'person' }, participants: [], roles: [] };
  if (name === 'fetchProjectAgenda' && slow) await slow.promise;
  return Response.json(answer);
};
const rest = async () => { for (let i = 0; i < 12; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

const SESSIONS = ['agenda', 'checklist', 'who did an item', 'group courses'];
const MEMBERS = [...SESSIONS, 'people', 'people to add'];
const PEOPLE = [...MEMBERS, 'assessments'];
const DETAILS = ['agenda', 'people', 'people to add', 'who did an item', 'assessments']; // a person can be in several projects
const ATTENDANCE = ['agenda', 'group courses'];
const GROUP = ['agenda', 'people', 'people to add'];
const TAUGHT = [...SESSIONS, 'assessments'];

test('a change refreshes what shows it, in its own project', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  // Some saves of the Settings tab use the other way to the server; what they are answered does not matter here
  let plans = []; // the training plans of the project's curriculums, as the server knows them
  const saves = async (url) => ({ data: { success: true, data: url.endsWith('/fetchProjectSettings') ? { trainingPlans: plans } : { curriculum: {} } } });
  const axios = new URL('../../src/utils/axios.js', import.meta.url).pathname;
  require.cache[axios] = { id: axios, filename: axios, loaded: true, exports: { __esModule: true, default: { post: saves, put: saves, delete: saves } } };
  const { store } = await load('store/index.js');
  const { projectApi, refreshSessions, refreshAnswers } = await load('store/api/projectApi.js');
  // Saved answers are kept for ten minutes; without this the test would wait for that
  t.after(async () => { slow?.resolve(); await rest(); store.dispatch(projectApi.util.resetApiState()); });
  const { currentProjectSet } = await load('store/entities/settingsSlice.js');
  const { eventCommands: event } = await load('store/commands/eventCommands.js');
  const group = await load('store/commands/groupCommands.js');
  const person = await load('store/commands/participantCommands.js');
  const settings = await load('store/commands/settingsCommands.js');
  const tab = await load('store/reducers/project/settings.js');
  globalThis.window = globalThis; // Only now: with a window, the store would look for a browser's storage
  const api = projectApi.endpoints;

  const questions = (id) => ({
    agenda: api.getProjectAgenda.initiate(id), people: api.getProjectParticipants.initiate(id), settings: api.getProjectSettings.initiate(id),
    roles: api.getAvailableRoles.initiate(id), checklist: api.getProjectChecklist.initiate(id),
    'who did an item': api.getParticipantChecklistProgress.initiate({ projectId: id, checklistItemId: 9 }), assessments: api.getProjectAssessments.initiate(id),
    needs: api.getNeedsAnalysis.initiate(id), notes: api.getDailyTrainingNotes.initiate({ projectId: id }),
    'people to add': api.getTrainingRecipientParticipants.initiate({ trainingRecipientId: 5, projectId: id }), 'group courses': api.getGroupCurriculums.initiate({ groupId: id * 10 })
  });
  const project = { projectId: 7 };
  const one = { ...project, eventId: 700, participantId: 70 };
  const everything = Object.keys(questions(7)).filter((name) => !['group courses', 'who did an item'].includes(name));

  // [the change, what is asked for again in project 7, what is no longer kept of project 2]
  const changes = {
    'attendance': [() => api.updateAttendanceStatus.initiate({ ...one, attendance_status: 'present' }), ATTENDANCE],
    'attendance, edit window': [() => event.updateAttendanceStatus({ ...one, attendanceStatus: 'present' }), ATTENDANCE],
    'person into a session': [() => api.addEventParticipant.initiate(one), SESSIONS],
    'person into a session, edit window': [() => event.addParticipantToEvent(one), SESSIONS],
    'person out of a session': [() => api.removeEventParticipant.initiate(one), SESSIONS],
    'person out of a session, edit window': [() => event.removeParticipantFromEvent(one), SESSIONS],
    'person to another session': [() => event.moveParticipantBetweenEvents({ ...one, fromEventId: 700, toEventId: 701 }), SESSIONS],
    'people and groups into a session': [() => event.addMultipleToEvent({ ...one, participants: [1], groups: [70] }), SESSIONS],
    'group into a session': [() => event.addGroupToEvent({ ...one, groupId: 70 }), SESSIONS],
    'course marked not needed': [() => api.markParticipantNotNeeded.initiate({ ...project, courseId: 1, enrolleeId: 70 }), SESSIONS],
    'new session': [() => event.createEvent({ ...project, eventData: { title: 'New' } }), SESSIONS],
    'session copied': [() => event.duplicateEvent({ ...project, originalEventId: one.eventId, duplicateData: { start: '2027-01-06', end: '2027-01-06' } }), SESSIONS],
    'session edited': [() => event.updateEvent({ ...one, updates: { title: 'New' } }), SESSIONS],
    'session deleted': [() => event.deleteEvent(one), SESSIONS],
    'a screen that saves a session by itself': [() => refreshSessions(7), SESSIONS],
    'schedule from a curriculum': [() => event.importCurriculumSchedule({ ...project, curriculumId: 1 }), [...SESSIONS, 'settings']],
    'new group': [() => api.addGroup.initiate({ ...project, groupData: {} }), GROUP],
    'group renamed': [() => api.updateGroup.initiate({ ...project, groupId: 70, updates: {} }), GROUP],
    'group deleted': [() => api.removeGroup.initiate({ ...project, groupId: 70 }), MEMBERS],
    'person into a group': [() => group.addParticipantToGroup({ ...one, groupId: 70 }), MEMBERS],
    'person out of a group': [() => group.removeParticipantFromGroup({ ...one, groupId: 70 }), MEMBERS],
    'person to another group': [() => group.moveParticipantBetweenGroups({ ...one, fromGroupId: 70, toGroupId: 71 }), MEMBERS],
    'several people into a group': [() => person.bulkAssignGroup({ ...project, participantIds: [70], groupId: 70 }), MEMBERS],
    'new person': [() => person.addParticipant({ ...project, participantData: {} }), PEOPLE],
    'several known people': [() => person.addMultipleParticipants({ ...project, participants: [{}] }), PEOPLE],
    'people from a file': [() => person.importParticipants({ ...project, participants: [{}], importType: 'csv' }), PEOPLE, DETAILS],
    'person removed': [() => person.removeParticipant(one), PEOPLE],
    'several people removed': [() => person.removeMultipleParticipants({ ...project, participantIds: [70] }), PEOPLE],
    'name of a person': [() => person.updateParticipant({ ...project, participantId: 'person', updates: { firstName: 'New' } }), DETAILS, DETAILS],
    'role of several people': [() => person.bulkAssignRole({ participantIds: ['person'], roleId: 1 }), DETAILS, DETAILS],
    'tool access of a person': [() => refreshAnswers('ProjectParticipants'), ['people', 'people to add'], ['people', 'people to add']],
    'score of an assessment': [() => api.recordAssessmentScore.initiate({ ...project, participantId: 'person' }), ['assessments'], ['assessments']],
    'assessment switched off': [() => api.toggleAssessmentForProject.initiate({ ...project, courseAssessmentId: 1 }), ['assessments'], ['assessments']],
    'daily note deleted': [() => api.deleteDailyTrainingNotes.initiate({ ...project, date: '2026-01-01' }), ['notes']],
    'needs analysis': [() => api.updateNeedsAnalysis.initiate(project), ['needs']],
    'instructor added': [() => tab.addProjectInstructor(7, 1, 'main'), ['agenda']],
    'instructor, main or assistant': [() => tab.updateProjectInstructorType(7, 1, 'assistant'), ['agenda']],
    'instructor removed': [() => tab.removeProjectInstructor(7, 1), ['agenda']],
    'curriculum added': [() => tab.addCurriculumToProject(7, 1), TAUGHT],
    'curriculum removed': [() => tab.removeCurriculumFromProject(7, 1, 70), TAUGHT],
    'dates and hours': [() => settings.updateSchedule({ ...project, startDate: '2026-01-01' }), ['agenda', 'settings']],
    'title or client': [() => settings.updateProjectInfo({ ...project, title: 'New' }), everything],
    // Without its project a change refreshes every project
    'attendance, project unknown': [() => api.updateAttendanceStatus.initiate({ eventId: 700, participantId: 70 }), ATTENDANCE, ATTENDANCE]
  };

  const saved = (key) => store.getState().projectApi.queries[key];
  for (const [change, [make, again, gone = []]] of Object.entries(changes)) {
    store.dispatch(projectApi.util.resetApiState());
    const ask = async (id) => { store.dispatch(currentProjectSet(id)); const all = Object.entries(questions(id)).map(([name, question]) => [name, store.dispatch(question)]); await rest(); return all; };
    const before = await ask(2);
    for (const [, question] of before) question.unsubscribe();
    const open = await ask(7);
    const at = new Map(open.map(([name, { queryCacheKey }]) => [name, saved(queryCacheKey).requestId]));
    await store.dispatch(make());
    await rest();
    assert.deepEqual(open.filter(([name, { queryCacheKey }]) => saved(queryCacheKey).requestId !== at.get(name)).map(([name]) => name).sort(), [...again].sort(), `${change}: asked for again`);
    assert.deepEqual(before.filter(([, { queryCacheKey }]) => !saved(queryCacheKey)).map(([name]) => name).sort(), [...gone].sort(), `${change}: no longer kept of the other project`);
    for (const [, question] of open) question.unsubscribe();
  }

  await t.test('the training plans to import follow the curriculums of the project', async () => {
    store.dispatch(currentProjectSet(7));
    for (const [now, change] of [[[{ id: 201 }], () => tab.addCurriculumToProject(7, 1)], [[], () => tab.removeCurriculumFromProject(7, 1, 70)]]) {
      plans = now;
      await store.dispatch(change()); await rest();
      assert.deepEqual(tab.selectTrainingPlans(store.getState()), now);
    }
  });

  await t.test('changes quickly after each other: the last answer is the one that is shown', async () => {
    store.dispatch(projectApi.util.resetApiState());
    const mark = () => store.dispatch(api.updateAttendanceStatus.initiate({ ...one, attendance_status: 'present' }));
    const shown = () => api.getProjectAgenda.select(7)(store.getState()).data?.events[0].present;
    for (const again of [mark, () => store.dispatch(refreshAnswers('ProjectAgenda'))]) {
      present = 0; slow = null;
      const agenda = store.dispatch(api.getProjectAgenda.initiate(7, { forceRefetch: true })); await rest();
      assert.equal(shown(), 0);
      slow = Promise.withResolvers();
      await mark(); await rest(); // its new agenda is on its way, with one person present
      present = again === mark ? 1 : 2; // or a screen saves the second one by itself
      await again(); await rest();
      assert.equal(shown(), 0); // the answer from between the two changes is never shown
      asked.length = 0; slow.resolve(); await rest();
      assert.equal(shown(), 2);
      assert.deepEqual(asked, ['fetchProjectAgenda']); // one more time, not one per change
      agenda.unsubscribe();
    }
    slow = null;
  });
});
