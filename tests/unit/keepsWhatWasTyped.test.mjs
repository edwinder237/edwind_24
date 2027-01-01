// Run with: node --test tests/unit/keepsWhatWasTyped.test.mjs
// After a refused save, a window stays open with what was typed. A command never throws by itself, so a screen that
// awaits one goes on after a refusal as if it had been saved, unless it looks. The network is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = require('../helpers/appModules.cjs');

const REASON = 'The made-up reason.';
const SETTINGS = { project: { id: 7, title: 'Made up' }, settings: { lunchTime: '12:00-13:00', timezone: 'America/Toronto' } };
let isRefusing;
let asked;
globalThis.Request = class extends Request { constructor(url, init) { super(new URL(url, 'http://made-up.test'), init); } };
globalThis.fetch = async (request) => {
  const name = new URL(request.url).pathname.split('/').pop();
  asked.push(name);
  if (name === 'fetchProjectSettings') return Response.json({ success: true, data: SETTINGS });
  if (isRefusing) return Response.json({ success: false, error: REASON, message: REASON, code: 'VALIDATION_ERROR' }, { status: 400 });
  const body = await request.clone().json().catch(() => ({}));
  return Response.json({ success: true, id: 5, title: body.title, objective: { id: 5, objective: body.objective }, project: { id: 7 }, settings: body });
};
const rest = async () => { for (let i = 0; i < 12; i += 1) await new Promise((done) => { setTimeout(done, 1); }); };

test('who saves hears whether it was saved', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store } = await load('store/index.js');
  const { projectApi } = await load('store/api/projectApi.js');
  const objectives = await load('store/api/courseObjectivesApi.js');
  const content = await load('store/api/courseContentApi.js');
  const { settingsCommands } = await load('store/commands/settingsCommands.js');
  globalThis.window = globalThis;
  t.after(async () => { await rest(); store.dispatch(projectApi.util.resetApiState()); });
  asked = [];

  await t.test('a course\'s checklist and the objectives answer true or false', async () => {
    const changes = {
      createChecklistItem: () => content.createChecklistItem({ courseId: 1, title: 'Typed' }), updateChecklistItem: () => content.updateChecklistItem({ id: 5, courseId: 1, title: 'Typed' }),
      addCourseObjective: () => objectives.addCourseObjective(1, 'Typed'), updateCourseObjective: () => objectives.updateCourseObjective(5, 'Typed'),
      addModuleObjective: () => objectives.addModuleObjective(11, 'Typed'), updateModuleObjective: () => objectives.updateModuleObjective(11, 5, 'Typed')
    };
    for (const [name, change] of Object.entries(changes)) {
      for (isRefusing of [true, false]) assert.equal(await store.dispatch(change()), !isRefusing, name);
    }
  });

  await t.test('a refused change of a project\'s settings leaves the settings on the screen alone', async () => {
    const reading = store.dispatch(projectApi.endpoints.getProjectSettings.initiate(7));
    await reading;
    const shown = () => store.getState().projectApi.queries['getProjectSettings(7)'].data;
    const before = shown();
    for (const change of [settingsCommands.updateSchedule({ projectId: 7, lunchTime: '11:00-12:00' }), settingsCommands.updateProjectInfo({ projectId: 7, title: 'Typed' })]) {
      isRefusing = true;
      asked = [];
      await store.dispatch(change);
      await rest();
      assert.equal(asked.length, 1, 'the change, and nothing asked again: that drew the tab anew');
      assert.equal(shown(), before, 'not even for a moment another answer: the form would fill itself in from it');
      isRefusing = false;
    }
    asked = [];
    await store.dispatch(settingsCommands.updateSchedule({ projectId: 7, lunchTime: '11:00-12:00' }));
    await rest();
    assert.deepEqual(asked, ['update-project-settings', 'fetchProjectSettings'], 'saved: asked again, as before');
    reading.unsubscribe();
  });
});

// These await a command without .unwrap(), and that is right: they look at the answer, or nothing was typed and nothing closes
const LOOKS_OR_NEEDS_NOT = [
  'Agenda-tab/components/MissingZoneNotice.js: updateSchedule',
  'Participants/components/ParticipantsTable/ParticipantsTable.js: addMultipleParticipants, addParticipant, bulkAssignGroup, bulkAssignRole, importParticipants, removeMultipleParticipants, removeParticipant',
  'Participants/components/ParticipantsTable/components/GroupDropdownCell.js: moveParticipantBetweenGroups',
  'Participants/components/ParticipantsTable/components/RoleDropdownCell.js: updateParticipant',
  'Participants/components/ParticipantsTable/components/TagSelectorCell.js: updateParticipant',
  'Settings-tab/hooks/useProjectSettings.js: addInstructor, removeInstructor, updateProjectCurriculums, updateProjectInfo, updateProjectTopics, updateSchedule'
];

test('every other screen that awaits a command hears a refusal', () => {
  const root = new URL('../../', import.meta.url).pathname;
  const found = [];
  for (const file of globSync('src/{sections,components,pages,hooks}/**/*.js', { cwd: root }).filter((one) => !one.startsWith('src/pages/api/'))) {
    const code = readFileSync(root + file, 'utf8');
    const silent = new Set();
    for (const call of code.matchAll(/await dispatch\(\s*\w+Commands\.(\w+)\(/g)) {
      let end = call.index + 'await dispatch('.length;
      for (let depth = 1; depth; end += 1) depth += { '(': 1, ')': -1 }[code[end]] ?? 0;
      if (!/^\s*\.unwrap\(\)/.test(code.slice(end))) silent.add(call[1]);
    }
    if (silent.size) found.push(`${file.split('Poject-page/').at(-1)}: ${[...silent].sort().join(', ')}`);
  }
  assert.deepEqual(found.sort(), LOOKS_OR_NEEDS_NOT);
});
