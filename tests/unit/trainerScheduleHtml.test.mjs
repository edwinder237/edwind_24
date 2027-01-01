// Run with: node --test tests/unit/trainerScheduleHtml.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrainerScheduleHtml, DAILY_FOCUS_MAX_LENGTH } from '../../src/lib/projects/trainerScheduleHtml.js';

const HOSTILE = '<script>alert(1)</script><img src=x onerror=alert(2)>';

function schedule(overrides = {}) {
  return buildTrainerScheduleHtml({
    projectTitle: 'Onboarding',
    projectGroups: [
      {
        groupName: 'Group one',
        participants: [{ participant: { participant: { firstName: 'Ana', lastName: 'Diaz', email: 'ana@example.test' } } }]
      }
    ],
    organizationLogoUrl: 'https://files.example.test/logo.png',
    events: [
      {
        id: 1,
        title: 'Kick-off',
        start: new Date('2026-01-05T15:00:00Z'),
        end: new Date('2026-01-05T16:00:00Z'),
        event_groups: [{ groups: { groupName: 'Group one' } }],
        event_attendees: []
      }
    ],
    dailyFocusData: { '2026-01-05': 'Welcome day' },
    timezone: 'UTC',
    language: 'en',
    ...overrides
  });
}

// What the schedule adds beyond the fixed template
const added = html => html.replace(buildTrainerScheduleHtml({ projectTitle: '', events: [], showLogo: false, timezone: 'UTC' }), '');

test('the schedule shows the project, its groups, its events and the day focus', () => {
  const html = schedule();
  assert.ok(html.includes('<strong>Onboarding</strong>'));
  assert.ok(html.includes('<strong>Group one</strong>'));
  assert.ok(html.includes('Ana Diaz'));
  assert.ok(html.includes('15:00–16:00'));
  assert.ok(html.includes('Kick-off'));
  assert.ok(html.includes('with: Group one'));
  assert.ok(html.includes('Welcome day'));
  assert.ok(html.includes('src="https://files.example.test/logo.png"'));
  assert.ok(!html.includes('{{'), 'no placeholder is left in the page');
});

test('text from records and from the sender is shown as text, never as markup', () => {
  const html = schedule({
    projectTitle: HOSTILE,
    projectGroups: [
      {
        groupName: HOSTILE,
        participants: [
          { participant: { participant: { firstName: HOSTILE, lastName: HOSTILE, email: 'x@example.test' } } },
          { participant: { participant: { email: HOSTILE } } }
        ]
      }
    ],
    events: [
      {
        id: 1,
        title: HOSTILE,
        start: new Date('2026-01-05T15:00:00Z'),
        end: new Date('2026-01-05T16:00:00Z'),
        event_groups: [{ groups: { groupName: HOSTILE } }],
        event_attendees: [
          { attendanceType: 'individual', enrollee: { participant: { firstName: HOSTILE, lastName: HOSTILE } } },
          { attendanceType: 'individual', enrollee: { participant: { email: HOSTILE } } }
        ]
      }
    ],
    dailyFocusData: { '2026-01-05': HOSTILE }
  });

  assert.ok(!html.includes('<script>alert(1)'), 'no script tag from data');
  assert.ok(!html.includes('<img src=x'), 'no image tag from data');
  assert.ok(!/onerror=alert\(2\)>/.test(html.replace(/&gt;/g, '')) || !html.includes('<img src=x onerror'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.equal((html.match(/<script/gi) || []).length, 0);
});

test('a logo address that is not a web address is not used, and one with quotes cannot break out', () => {
  for (const logo of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', '"><script>alert(1)</script>']) {
    const html = schedule({ organizationLogoUrl: logo });
    assert.ok(!html.includes(logo), `${logo} must not appear`);
    assert.equal((html.match(/<script/gi) || []).length, 0);
  }
  const quoted = schedule({ organizationLogoUrl: 'https://files.example.test/a"onload="alert(1)' });
  assert.ok(!quoted.includes('"onload="'));
});

test('a logo address with characters that mean something to text replacement is kept as written', () => {
  for (const [address, written] of [['https://files.example.test/a$&b.png', 'a$&amp;b.png'], ["https://files.example.test/a$'$`$1$$.png", 'a$&#039;$%60$1$$.png']]) {
    const html = schedule({ organizationLogoUrl: address });
    assert.ok(html.includes(`<img src="https://files.example.test/${written}"`), html.match(/<img src="https:\/\/files[^>]*>/)?.[0]);
    assert.equal(html.length - schedule({ organizationLogoUrl: 'https://files.example.test/' }).length, written.length, 'nothing else is copied in');
  }
});

test('characters that mean something to text replacement are kept as written', () => {
  const html = schedule({
    projectTitle: 'Price $& and $1 and $`',
    events: [{ id: 1, title: 'Cost $& $1 $$', start: new Date('2026-01-05T15:00:00Z'), end: null, event_groups: [], event_attendees: [] }],
    projectGroups: [{ groupName: 'Team $&', participants: [] }]
  });
  assert.ok(html.includes('Price $&amp; and $1 and $`'));
  assert.ok(html.includes('Cost $&amp; $1 $$'));
  assert.ok(html.includes('Team $&amp;'));
});

test('text that looks like one of the template\'s markers is shown as written', () => {
  const marker = '{{#GROUPS_SECTION}} x {{/GROUPS_SECTION}} {{#SCHEDULE_DAYS}}{{/SCHEDULE_DAYS}} {{PROJECT_TITLE}}';
  const count = (html, text) => html.split(text).length - 1;
  const plain = schedule();
  for (const change of [
    { projectTitle: marker },
    { projectTitle: '{{#GROUPS_SECTION}}' },
    { projectGroups: [{ groupName: marker, participants: [] }] },
    { dailyFocusData: { '2026-01-05': marker } },
    { events: [{ id: 1, title: marker, start: new Date('2026-01-05T15:00:00Z'), end: null, event_groups: [], event_attendees: [] }] }
  ]) {
    const html = schedule(change);
    assert.ok(html.includes(change.projectTitle || marker), 'shown as written');
    assert.equal(count(html, 'class="row row-4-0"'), count(plain, 'class="row row-4-0"'), 'the groups appear once');
    assert.equal(count(html, 'MONDAY'), count(plain, 'MONDAY'), 'the days appear once');
    assert.ok(html.trim().endsWith('</html>'));
  }
  assert.doesNotMatch(plain, /{{/);
});

test('without events no marker is left in the page', () => {
  assert.doesNotMatch(buildTrainerScheduleHtml({ projectTitle: 'Empty', events: [], timezone: 'UTC' }), /{{/);
});

test('the day focus is text with a length cap, and other types are ignored', () => {
  const long = schedule({ dailyFocusData: { '2026-01-05': 'f'.repeat(DAILY_FOCUS_MAX_LENGTH + 50) } });
  assert.ok(long.includes('f'.repeat(DAILY_FOCUS_MAX_LENGTH)));
  assert.ok(!long.includes('f'.repeat(DAILY_FOCUS_MAX_LENGTH + 1)));

  for (const focus of [{ '2026-01-05': { html: HOSTILE } }, { '2026-01-05': [HOSTILE] }, 'not an object', null]) {
    const html = schedule({ dailyFocusData: focus });
    assert.ok(!html.includes('Focus of the day'), 'a day without one says nothing about it');
    assert.equal((html.match(/<script/gi) || []).length, 0);
  }
});

test('the options change the page, and an unknown language falls back to English', () => {
  assert.ok(!schedule({ showFocusOfDay: false }).includes('Focus of the day'));
  assert.ok(!schedule({ showLogo: false }).includes('logo.png'));
  assert.ok(schedule({ language: 'fr' }).includes('Horaire'));
  assert.ok(schedule({ language: 'fr' }).includes('LUNDI'));
  assert.ok(schedule({ language: '<script>' }).includes('Schedule'));
  assert.ok(schedule({ showTimezone: true, timezone: 'America/Toronto' }).includes('(America/Toronto'));
});

test('without a logo of the organization the page has no logo', () => {
  const pictures = html => [...html.matchAll(/<img[^>]*src="([^"]*)"/g)].map(([, address]) => address);
  const withoutRow = pictures(schedule({ showLogo: false }));
  for (const logo of [null, undefined, '', 'javascript:alert(1)']) {
    const html = schedule({ organizationLogoUrl: logo });
    assert.deepEqual(pictures(html), withoutRow);
    assert.ok(!html.includes('{{') && html.includes('Kick-off') && html.includes('<strong>Onboarding</strong>'));
  }
  assert.equal(pictures(schedule()).length, withoutRow.length + 1);
});

test('the two strips of colour say nothing when they don\'t load', () => {
  const pictures = schedule().match(/<img[^>]*>/g).filter((picture) => !picture.includes('Organization Logo'));
  assert.equal(pictures.length, 2);
  for (const picture of pictures) assert.ok(picture.includes(' alt=""') && !picture.includes('title='), picture);
});

test('with no groups and no events the page is still complete', () => {
  const html = buildTrainerScheduleHtml({ projectTitle: 'Empty', projectGroups: [], events: [], timezone: 'UTC' });
  assert.ok(html.includes('<strong>Empty</strong>'));
  assert.ok(html.trim().endsWith('</html>'));
  assert.ok(added(schedule()).length > 0);
});
