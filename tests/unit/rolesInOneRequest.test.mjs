// Run with: node --test tests/unit/rolesInOneRequest.test.mjs
// Saving the roles of a course and of its modules is one request: all of them, or none. Only what somebody changed is in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assignmentsAfter, isTouched, roleChanges } from '../../src/utils/roleChanges.js';

const { React, act, load, drawInApp, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

const ticked = (required) => ({ chosen: new Set(Object.keys(required).map(Number)), required: new Map(Object.entries(required).filter(([, value]) => value !== undefined).map(([role, value]) => [Number(role), value])) });
/** `shown` is what the screen showed at first: what is saved, unless it ticked more by itself */
const place = (entityType, entityId, saved, required, shown = Object.fromEntries(saved.map((one) => [one.roleId, one.isRequired]))) => ({ entityType, entityId, saved, before: ticked(shown), ...ticked(required) });
const given = (id, roleId, isRequired = true) => ({ id, roleId, isRequired });

test('what goes, what comes and what is only required or not, of the course and of each module', () => {
  const places = [place('course', 5, [given(1, 10), given(2, 20)], { 20: false, 30: true }), place('module', 7, [given(1, 10), given(3, 20, false)], { 10: true, 20: false }), place('module', 8, [], { 20: undefined })];
  const operations = roleChanges(places);
  assert.deepEqual(operations, [
    { type: 'DELETE', entityType: 'course', assignmentId: 1 },
    { type: 'UPDATE', entityType: 'course', assignmentId: 2, isRequired: false },
    { type: 'CREATE', entityType: 'course', entityId: 5, roleId: 30, isRequired: true },
    { type: 'CREATE', entityType: 'module', entityId: 8, roleId: 20, isRequired: true }
  ]);

  // The course and a module each have an assignment 1: only the one of the course goes
  const results = operations.map((operation) => ({ operation, result: { DELETE: { deleted: true }, CREATE: given(90 + operation.entityId, operation.roleId), UPDATE: given(2, 20, false) }[operation.type] }));
  assert.deepEqual(places.map((one) => assignmentsAfter(one, results)), [[given(2, 20, false), given(95, 30)], places[1].saved, [given(98, 20)]]);
  assert.deepEqual(roleChanges(places.map((one) => ({ ...one, saved: assignmentsAfter(one, results) }))), [], 'nothing is left to save');
});

test('a role that the screen ticked by itself, or doesn\'t show, and nobody touched is not in it', () => {
  const byItself = { 10: true, 20: true };
  const untouched = [place('module', 7, [given(1, 10)], byItself, byItself), place('module', 8, [given(2, 30)], byItself, byItself)];
  assert.deepEqual([roleChanges(untouched), isTouched(untouched)], [[], false], 'neither written nor taken away');
  // Taken off again: it was never saved. Only the switch "Required" makes it somebody's own choice
  const off = [place('module', 7, [given(1, 10)], { 10: true }, byItself)];
  assert.deepEqual([roleChanges(off), isTouched(off)], [[], true]);
  assert.deepEqual(roleChanges([place('module', 7, [given(1, 10)], { 10: true, 20: false }, byItself)]), [{ type: 'CREATE', entityType: 'module', entityId: 7, roleId: 20, isRequired: false }]);
});

const ROLES = [{ id: 10, title: 'Made-up lead' }, { id: 20, title: 'Made-up learner' }];
const changes = [];
let held = { course: [given(1, 10), given(2, 20)], module: [given(3, 10), given(4, 20)] };
let reads = 0;
let answer;
const inside = (node, name) => React.Children.toArray(node).flatMap((child) => (typeof child !== 'object' ? [] : [...(child.type?.displayName === name ? [child.props] : []), ...Object.values(child.props).flatMap((value) => (Array.isArray(value) || React.isValidElement(value) ? inside(value, name) : []))]));
const rest = () => act(() => new Promise((done) => { setTimeout(done, 20); }));
const button = (says) => inside(shown('CardHeader')[0].action, 'Button').find(({ children }) => children === says);
const ticks = () => shown('ListItem').map(({ children }) => inside(children, 'Checkbox')[0]);

test('on the screen: one request, and the screen goes on from what was saved', async (t) => {
  const { default: axios } = await load('utils/axios.js');
  const { store } = await load('store/index.js');
  t.mock.method(console, 'error', () => {});
  axios.defaults.adapter = async (config) => {
    const reply = (status, data) => { const response = { status, data, headers: {}, config }; if (status < 400) return response; throw Object.assign(new Error('refused'), { config, response }); };
    if (config.method === 'get') { reads += 1; return reply(200, { course: { id: 5, assignments: held.course }, modules: held.modules ?? [{ id: 7, title: 'One', assignments: held.module }], availableRoles: ROLES }); }
    changes.push([config.method, config.url, JSON.parse(config.data ?? 'null')]);
    return reply(...await answer(JSON.parse(config.data ?? 'null')));
  };
  const said = () => store.getState().snackbar.message;
  const done = ({ operations = [] }) => [200, { results: operations.map((operation) => ({ operation, result: operation.type === 'DELETE' ? { deleted: true } : given(50 + operation.roleId, operation.roleId, operation.isRequired) })) }];
  const route = '/api/courses/bulk-role-assignments';

  await drawInApp(t, 'components/UnifiedRoleAssignmentManager.js', {}, { courseId: '5', modules: [{ id: 7, title: 'One' }] });
  await rest();
  assert.deepEqual(ticks().map(({ checked }) => checked), [true, true]);

  // Off for the course takes it from the module too. While it is saved nothing else can be changed
  let letGo;
  answer = (sent) => new Promise((go) => { letGo = () => go(done(sent)); });
  await act(async () => ticks()[0].onChange());
  await act(async () => { button('Save All Changes').onClick(); });
  assert.deepEqual([button('Saving...').disabled, button('Discard').disabled, ticks().every(({ disabled }) => disabled)], [true, true, true]);
  letGo();
  await rest();
  assert.deepEqual(changes.splice(0), [['post', route, { operations: [{ type: 'DELETE', entityType: 'course', assignmentId: 1 }, { type: 'DELETE', entityType: 'module', assignmentId: 3 }] }]]);
  assert.equal(said(), 'Role assignments saved successfully');
  assert.deepEqual([ticks().map(({ checked }) => checked), button('Save All Changes').disabled, reads], [[true], true, 1], 'the role is gone from the screen');

  // Not saved: what was ticked stays, and a second try asks for the same
  answer = async () => [500, { error: 'Internal', code: 'INTERNAL_ERROR' }];
  await act(async () => ticks()[0].onChange());
  for (let tries = 0; tries < 2; tries += 1) { await act(async () => { button('Save All Changes').onClick(); }); await rest(); }
  assert.deepEqual(changes.splice(0), Array(2).fill(['post', route, { operations: [{ type: 'DELETE', entityType: 'course', assignmentId: 2 }, { type: 'DELETE', entityType: 'module', assignmentId: 4 }] }]));
  assert.deepEqual([said(), shown('Alert')[0].children, ticks()[0].checked], ['The roles could not be saved. Please try again.', 'The roles could not be saved. Please try again.', false]);

  // Somebody else was faster: the screen shows what there is now
  held = { course: [given(9, 10)], module: [] };
  answer = async () => [404, { error: 'Role assignment not found', code: 'NOT_FOUND', statusCode: 404 }];
  await act(async () => { button('Save All Changes').onClick(); });
  await rest();
  assert.match(said(), /^The roles have changed in the meantime, so this was not saved\./);
  assert.deepEqual([shown('ListItem').length, ticks()[0].checked, button('Save All Changes').disabled, reads], [1, true, true, 2]);

  // On and off again is nothing to save; and discarding asks for the roles that are saved
  changes.length = 0;
  held = { course: [given(9, 10)], module: [given(8, 10)] };
  await act(async () => ticks()[0].onChange());
  await act(async () => { button('Discard').onClick(); });
  await rest();
  assert.deepEqual([said(), ticks()[0].checked, reads], ['Changes discarded successfully', true, 3]);
  await act(async () => ticks()[0].onChange());
  await act(async () => ticks()[0].onChange());
  await act(async () => { button('Save All Changes').onClick(); });
  assert.deepEqual([said(), changes, button('Save All Changes').disabled], ['Nothing to save: the roles are as they were', [], true]);
});

test('on the screen: a role taken from a module doesn\'t come back with the next save', async (t) => {
  const { store } = await load('store/index.js');
  const said = () => store.getState().snackbar.message;
  const module = (id, title, assignments) => ({ id, title, assignments });
  held = { course: [given(1, 10), given(2, 20)], modules: [module(7, 'One', [given(3, 10)])] };
  changes.length = 0;
  answer = async ({ operations }) => [200, { results: operations.map((operation) => ({ operation, result: operation.type === 'DELETE' ? { deleted: true } : given(70, operation.roleId, operation.isRequired) })) }];
  await drawInApp(t, 'components/UnifiedRoleAssignmentManager.js', {}, { courseId: '6', modules: [{ id: 7, title: 'One' }] });
  await rest();
  const save = async () => { await act(async () => { button('Save All Changes').onClick(); }); await rest(); return changes.splice(0).flatMap(([, , { operations }]) => operations); };

  // Role 20 is ticked for the module by default, and was taken from it before
  await act(async () => ticks()[0].onChange());
  assert.deepEqual(await save(), [{ type: 'DELETE', entityType: 'course', assignmentId: 1 }, { type: 'DELETE', entityType: 'module', assignmentId: 3 }]);
  assert.equal(button('Save All Changes').disabled, true);
  await act(async () => ticks()[0].onChange());
  await act(async () => ticks()[0].onChange());
  assert.deepEqual([await save(), said()], [[], 'Nothing to save: the roles are as they were']);
});
