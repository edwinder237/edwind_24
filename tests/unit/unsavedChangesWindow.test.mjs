// Run with: node --test tests/unit/unsavedChangesWindow.test.mjs
// Enter in the "Unsaved Changes" window never throws something away: the button that keeps it has the focus. A new
// project asks it (AddProject.js), and a training plan that gets fewer days (curriculums/edit, with words of its own).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { act, drawInApp, shown } = createRequire(import.meta.url)('../helpers/drawnScreen.cjs');

for (const [words, keep, remove] of [[{}, 'Cancel', 'Discard'], [{ title: 'Fewer days', message: 'Days go', keepEditingLabel: 'Keep all days', discardLabel: 'Remove' }, 'Keep all days', 'Remove']]) {
  test(`the focus is on "${keep}", and the two buttons keep their place`, async (t) => {
    const done = [];
    await drawInApp(t, 'components/Dialogs/UnsavedChangesDialog.js', {}, { open: true, onClose: () => done.push('kept'), onDiscard: () => done.push('gone'), ...words });
    const buttons = shown('Button');
    assert.deepEqual(buttons.map(({ children, variant, autoFocus }) => [children, variant, autoFocus === true]), [[keep, 'text', true], [remove, 'contained', false]]);
    await act(async () => buttons.find(({ autoFocus }) => autoFocus).onClick());
    assert.deepEqual(done, ['kept']);
  });
}
