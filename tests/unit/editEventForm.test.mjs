// Run with: node --test tests/unit/editEventForm.test.mjs
// The agenda's "Edit Event" dialog draws once with its form before it loads the event. Closing it
// used to reset the form without its list of groups, so the next opening stopped the page (issue
// #232). The empty form is now one function, used at the start and on close, with every field.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('../helpers/routeLoader.mjs', import.meta.url);
const folder = new URL('../../src/sections/apps/project-manager/Poject-page/Agenda-tab/features/events/dialogs/', import.meta.url);
const { changedGroups, emptyEventForm, groupIdsOf } = await import(new URL('editEventForm.js', folder).href);
const dialog = readFileSync(new URL('EditEventDialog.js', folder), 'utf8');

/** The top-level keys of the object literal that starts at `start` ("{"). */
function keysOf(source, start) {
  const keys = [];
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    const c = source[i];
    if ('{[('.includes(c)) depth += 1;
    else if ('}])'.includes(c)) { depth -= 1; if (depth === 0) return keys; }
    else if (depth === 1 && /[{,\s]/.test(source[i - 1])) {
      const key = /^([A-Za-z_$][\w$]*)\s*:/.exec(source.slice(i));
      if (key) { keys.push(key[1]); i += key[0].length - 1; }
    }
  }
  return keys;
}

test('the empty form has every field, a list as a list, and a fresh copy each time', () => {
  const form = emptyEventForm('#123456');
  assert.deepEqual(form.selectedGroups, []);
  assert.deepEqual([form.color, form.backgroundColor], ['#123456', '#123456']);
  assert.notEqual(emptyEventForm('#123456').selectedGroups, form.selectedGroups, 'not shared between openings');
});

test('every list or text the dialog reads from its form is in the empty form, with its type', () => {
  const form = emptyEventForm('#123456');
  const read = [...dialog.matchAll(/formData\.(\w+)\.(includes|map|filter|some|every|forEach|length|find|trim)\b/g)];
  assert.ok(read.length > 0, 'the dialog reads lists from its form');
  for (const [, field, method] of read) {
    assert.ok(field in form, `${field} is in the empty form`);
    assert.ok(Array.isArray(form[field]) || typeof form[field] === 'string', `${field} can be read with ${method}`);
  }
});

test('the dialog starts and closes with the whole empty form, and loads every field of it', () => {
  assert.match(dialog, /useState\(\(\) => emptyEventForm\(theme\.palette\.primary\.main\)\)/);
  const close = dialog.slice(dialog.indexOf('const handleClose = () => {'), dialog.indexOf('onClose();', dialog.indexOf('const handleClose = () => {')));
  assert.match(close, /setFormData\(emptyEventForm\(theme\.palette\.primary\.main\)\)/);
  // Any other whole form the dialog sets (loading an event) names every field of the empty form
  const fields = Object.keys(emptyEventForm('#123456')).sort();
  const whole = [...dialog.matchAll(/setFormData\(\{/g)];
  assert.ok(whole.length > 0, 'the event is loaded into the form');
  for (const set of whole) assert.deepEqual(keysOf(dialog, set.index + 'setFormData('.length).sort(), fields, `setFormData at line ${dialog.slice(0, set.index).split('\n').length}`);
});

test('the groups go along only when somebody changed them in the form', () => {
  const event = { event_groups: [{ groupId: 1 }, { groups: { id: 2 } }, { groupId: null }] };
  assert.deepEqual(groupIdsOf(event), [1, 2]);
  assert.deepEqual(groupIdsOf({}), []);
  for (const same of [[1, 2], [2, 1]]) assert.deepEqual(changedGroups(event, same), {});
  assert.deepEqual(changedGroups({}, []), {}, 'an event whose groups the screen does not know keeps them');
  for (const other of [[1, 2, 3], [1], [], [1, 3]]) assert.deepEqual(changedGroups(event, other), { selectedGroups: other });
  const save = dialog.slice(dialog.indexOf('const handleSubmit = async () => {'), dialog.indexOf('const handleDeleteClick'));
  assert.match(save, /const \{ selectedGroups, \.\.\.fields \} = formData;/);
  assert.match(save, /\.\.\.fields,\s+\.\.\.changedGroups\(event, selectedGroups\)/);
  assert.doesNotMatch(save, /\.\.\.formData/);
});
