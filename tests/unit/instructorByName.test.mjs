// Run with: node --test tests/unit/instructorByName.test.mjs
// An instructor typed by name in the new project window: what is in the field and who is chosen always agree, and
// when nobody is, the field says why. The field is the real one, the server a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, load, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const SAM = { id: 1, firstName: 'Sam', lastName: 'Made Up', email: 'sam@made-up.test' };
let asked, refuse, chosen;
const { default: axios } = await load('utils/axios.js');
axios.defaults.adapter = async (config) => {
  const answer = (status, data) => (status < 400 ? { status, data, config, headers: {} } : Promise.reject(Object.assign(new Error('refused'), { response: { status, data } })));
  if (config.method === 'get') return answer(200, [SAM]);
  const body = JSON.parse(config.data);
  asked.push([body.firstName, body.lastName]);
  return refuse ? answer(...refuse) : answer(201, { success: true, data: { id: 2, ...body } });
};

const field = () => shown('Autocomplete').at(-1);
const shownIn = () => { const { helperText, error } = field().renderInput({ slotProps: { input: {}, htmlInput: {} } }) /* the params of MUI 9's Autocomplete */.props; return [field().inputValue, error, helperText]; };
const type = (text) => act(async () => field().onInputChange({}, text, 'input'));
const confirm = (value) => act(async () => field().onChange({}, value));
const leave = () => act(async () => field().onBlur({}));
const open = async (t, initialValue = null) => {
  [asked, refuse, chosen] = [[], null, 'as before'];
  await drawInApp(t, 'sections/apps/project-manager/projects-list/InstructorPicker.js', {}, { initialValue, handleInstructorChange: (person) => { chosen = person; } });
};

test('one word is no name yet: the field says so, keeps it and asks nobody', async (t) => {
  for (const value of ['Anna', { isNew: true, name: 'Anna' }]) {
    await open(t);
    await type('Anna');
    await confirm(value);
    assert.deepEqual(shownIn(), ['Anna', true, 'A new instructor needs a first and a last name']);
    await leave();
    assert.equal(shownIn()[2], 'A new instructor needs a first and a last name');
    await type('Anna S');
    assert.deepEqual(shownIn(), ['Anna S', false, '']);
    assert.deepEqual(asked, []);
  }
});

test('Enter does the same as "Create"', async (t) => {
  for (const value of ['  Anna  Maria Smith ', { isNew: true, name: 'Anna  Maria Smith' }]) {
    await open(t);
    await type('Anna Maria Smith');
    await confirm(value);
    assert.deepEqual(asked, [['Anna', 'Maria Smith']]);
    assert.deepEqual([chosen.id, field().value.id, shownIn()[2]], [2, 2, '']);
  }
});

test('the name of somebody in the list chooses that person', async (t) => {
  for (const finish of [() => confirm('sam made up'), leave]) {
    await open(t);
    await type('Sam Made Up');
    await finish();
    assert.deepEqual([chosen, asked], [SAM, []]);
  }
});

test('whoever was chosen isn\'t any more once another name is typed', async (t) => {
  await open(t, SAM);
  await type('Anna');
  assert.equal(chosen, null);
  await act(async () => field().onInputChange(null, '', 'reset')); // the field does this by itself when nobody is chosen
  await leave();
  assert.deepEqual(shownIn(), ['Anna', true, '"Anna" is not chosen yet. Press Enter to create this instructor, or pick one from the list.']);
});

test('the server\'s reason is shown, and the name stays', async (t) => {
  const limit = 'You have reached the limit of instructors';
  for (const [answer, said] of [[[403, { error: 'Limit', code: 'LIMIT', message: limit }], limit], [[500, { error: 'x', code: 'INTERNAL_ERROR' }], 'The instructor could not be created. Please try again.']]) {
    await open(t);
    refuse = answer;
    await type('Anna Smith');
    await confirm('Anna Smith');
    assert.deepEqual(shownIn(), ['Anna Smith', true, said]);
    assert.equal(chosen, 'as before');
  }
});
