// The key screens. `steps` is what to click before the picture.
const pause = (page, ms = 1000) => page.waitForTimeout(ms);
const press = (name) => (page) => page.getByRole('button', { name }).first().click();
const tab = (name) => async (page) => {
  await page.getByRole('tab', { name }).click();
  await pause(page, 1200);
};
const settings = (name) => async (page) => {
  await tab('Settings')(page);
  await press(name)(page);
};
const PROJECT = '/projects/7'; // the project of prisma/seed-corporate.js

export const SCREENS = [
  { name: 'projects', url: '/projects' },
  { name: 'projects-sort', url: '/projects', steps: (page) => page.locator('[role=combobox],[aria-haspopup=listbox]').first().click(), wideOnly: true },
  { name: 'projects-filters', url: '/projects', steps: press(/filters/i), wideOnly: true },
  { name: 'projects-card-menu', url: '/projects', steps: (page) => page.locator('[aria-label*="more" i],[aria-haspopup=true]').last().click() },
  { name: 'add-project', url: '/projects', steps: async (page) => { await press(/add project/i)(page); await page.getByRole('dialog').first().waitFor(); } },
  { name: 'agenda', url: PROJECT },
  { name: 'agenda-event', url: PROJECT, steps: async (page) => { await page.getByText('Communication Skills — Session 1').first().click(); await pause(page); } },
  { name: 'agenda-week', url: PROJECT, steps: press('Week'), wideOnly: true },
  { name: 'agenda-month', url: PROJECT, steps: press('Month'), wideOnly: true },
  { name: 'groups', url: PROJECT, steps: tab('Groups') },
  { name: 'participants-drawer', url: PROJECT, steps: async (page) => { await press('participants management')(page); await pause(page); } },
  { name: 'checklist', url: PROJECT, steps: tab('Checklist') },
  { name: 'assessments', url: PROJECT, steps: tab('Assessments') },
  { name: 'overview', url: PROJECT, steps: tab('Overview') },
  { name: 'journal', url: PROJECT, steps: async (page) => { await tab('Overview')(page); await page.getByText('Training Journal').first().click(); } },
  { name: 'settings-info', url: PROJECT, steps: settings(/Project Information/) },
  { name: 'settings-schedule', url: PROJECT, steps: settings(/Project Schedule/) },
  { name: 'settings-date-open', url: PROJECT, steps: async (page) => { await settings(/Project Schedule/)(page); await press(/choose date/i)(page); }, wideOnly: true },
  { name: 'settings-time-open', url: PROJECT, steps: async (page) => { await settings(/Project Schedule/)(page); await press(/choose time/i)(page); }, wideOnly: true },
  { name: 'dashboard', url: '/project-manager/dashboard' },
  { name: 'dashboard-date', url: '/project-manager/dashboard', steps: press(/choose date/i), wideOnly: true },
  { name: 'timeline', url: '/project-manager/projects/timeline' },
  { name: 'courses', url: '/courses' },
  { name: 'course', url: '/courses/1' },
  { name: 'curriculums', url: '/curriculums' },
  { name: 'curriculum-edit', url: '/curriculums/edit/4' },
  { name: 'recipients', url: '/project-manager/training-recipients' },
  { name: 'team', url: '/project-manager/my-team' },
  { name: 'configuration', url: '/project-manager/configuration' },
  { name: 'users', url: '/admin/users' },
  { name: 'users-invite', url: '/admin/users', steps: press(/invite/i) },
  { name: 'roles', url: '/admin/roles' },
  { name: 'landing', url: '/landing' },
  { name: 'landing-visitor', url: '/landing', signedOut: true },
  { name: 'sign-up', url: '/signup', signedOut: true },
  { name: 'organization-settings', url: '/organization-settings' }
];
