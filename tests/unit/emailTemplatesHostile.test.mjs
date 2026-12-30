// Run with: node --test tests/unit/emailTemplatesHostile.test.mjs
//
// Renders the three email templates with hostile values in every field and
// compares the result with the same email made from harmless values: the
// hostile values may change the text, never the structure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCredentialsTemplate } from '../../src/lib/email/templates/credentials.js';
import { generateSurveyTemplate } from '../../src/lib/email/templates/survey.js';
import { generateModuleLinkTemplate } from '../../src/lib/email/templates/moduleLink.js';

const HOSTILE = [
  '<script>alert(1)</script>',
  '"><img src=x onerror=alert(1)>',
  "'><svg onload=alert(1)>",
  '</td></tr></table><h1>injected</h1>',
  '<a href="https://evil.test">click</a>',
  '--><script>alert(1)</script><!--',
  '</style><script>alert(1)</script>',
  '&lt;already&gt; &amp; "quoted" \'single\''
];
const HOSTILE_LINKS = [
  'javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'https://evil.test/"onmouseover="alert(1)',
  'https://evil.test/><script>alert(1)</script>',
  ' jaVasCript:alert(1)',
  'vbscript:msgbox(1)',
  'https://user:pass@evil.test/'
];

// Every tag with its attribute names, in order: the structure of the page without its text or values
function structure(html) {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  return [...withoutComments.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*\/?>/g)].map(match => {
    const names = [...match[2].matchAll(/\s+([a-zA-Z-]+)(?:="[^"]*")?/g)].map(attribute => attribute[1]);
    return `${match[0].startsWith('</') ? '/' : ''}${match[1].toLowerCase()}[${names.join(',')}]`;
  });
}
const links = html => [...html.matchAll(/\s(?:href|src)="([^"]*)"/g)].map(match => match[1]);
const comments = html => (html.match(/<!--/g) || []).length;

function check(name, render, harmless, fields, linkFields) {
  const base = render(harmless);
  const baseStructure = structure(base);
  assert.ok(baseStructure.length > 20, `${name}: the harmless email has a real structure`);

  for (const value of HOSTILE) {
    for (const field of fields) {
      const html = render(field.set(structuredClone(harmless), value));
      assert.deepEqual(structure(html), baseStructure, `${name}.${field.name} = ${value}: no element or attribute may appear or disappear`);
      assert.equal(comments(html), comments(base), `${name}.${field.name} = ${value}: no comment may open or close`);
      // a real tag needs a real "<": escaped text such as &lt;script&gt; is only text
      assert.ok(!/<script|<svg|<img src=x|<h1>injected/i.test(html), `${name}.${field.name} = ${value}: no tag from a value`);
    }
  }

  for (const value of HOSTILE_LINKS) {
    for (const field of linkFields) {
      const html = render(field.set(structuredClone(harmless), value));
      for (const link of links(html)) {
        assert.match(link, /^(https?:\/\/[^\s"<>]*|#)$/, `${name}.${field.name} = ${value}: every link is a plain web address`);
        assert.ok(!/^https?:\/\/[^/]*@/.test(link), `${name}.${field.name} = ${value}: no sign-in part in a link`);
      }
      assert.ok(!/javascript:|vbscript:|data:text/i.test(links(html).join(' ')), `${name}.${field.name} = ${value}`);
      const hostileStructure = structure(html);
      // a refused link may remove its own <a> or <img>; nothing else may change, and nothing may be added
      assert.ok(hostileStructure.length <= baseStructure.length, `${name}.${field.name} = ${value}: nothing is added`);
      assert.ok(hostileStructure.every(tag => baseStructure.includes(tag)), `${name}.${field.name} = ${value}: no new kind of element`);
    }
  }
}

const field = (name, set) => ({ name, set });

// A proper web address still has to be escaped where it is written: "&" must become "&amp;"
const AMPERSAND_LINK = 'https://ok.example.test/path?a=1&b=2';
function checkLinkEscaping(name, render, harmless, linkFields) {
  for (const field of linkFields) {
    const html = render(field.set(structuredClone(harmless), AMPERSAND_LINK));
    assert.ok(html.includes('path?a=1&amp;b=2'), `${name}.${field.name}: the link is written`);
    assert.ok(!html.includes('path?a=1&b=2'), `${name}.${field.name}: and never without its escaping`);
  }
}

test('the credentials email keeps its structure whatever the values', () => {
  const harmless = {
    participantName: 'Ana Diaz',
    projectName: 'Onboarding',
    organizationLogoUrl: 'https://files.example.test/logo.png',
    credentials: [
      { tool: 'CRM', toolType: 'web', username: 'ana', accessCode: 'code-1', toolUrl: 'https://crm.example.test/login', toolDescription: 'Main tool' },
      { tool: 'Mail', toolType: null, username: 'ana@example.test', accessCode: 'code-2', toolUrl: null, toolDescription: null }
    ]
  };
  const linkFields = [
    field('toolUrl', (v, x) => { v.credentials[0].toolUrl = x; return v; }),
    field('organizationLogoUrl', (v, x) => ({ ...v, organizationLogoUrl: x }))
  ];
  check('credentials', generateCredentialsTemplate, harmless, [
    field('participantName', (v, x) => ({ ...v, participantName: x })),
    field('projectName', (v, x) => ({ ...v, projectName: x })),
    field('tool', (v, x) => { v.credentials[0].tool = x; return v; }),
    field('toolType', (v, x) => { v.credentials[0].toolType = x; return v; }),
    field('username', (v, x) => { v.credentials[0].username = x; return v; }),
    field('accessCode', (v, x) => { v.credentials[0].accessCode = x; return v; }),
    field('toolDescription', (v, x) => { v.credentials[0].toolDescription = x; return v; })
  ], linkFields);
  checkLinkEscaping('credentials', generateCredentialsTemplate, harmless, linkFields);
});

test('the survey email keeps its structure whatever the values', () => {
  const harmless = {
    participantName: 'Ana Diaz',
    surveyUrl: 'https://forms.example.test/s/1',
    surveyTitle: 'How was it?',
    projectName: 'Onboarding',
    organizationLogoUrl: 'https://files.example.test/logo.png',
    instructorName: 'Lee Lead'
  };
  check('survey', generateSurveyTemplate, harmless, ['participantName', 'surveyTitle', 'projectName', 'instructorName'].map(name => field(name, (v, x) => ({ ...v, [name]: x }))),
    ['surveyUrl', 'organizationLogoUrl'].map(name => field(name, (v, x) => ({ ...v, [name]: x }))));
  checkLinkEscaping('survey', generateSurveyTemplate, harmless, ['surveyUrl', 'organizationLogoUrl'].map(name => field(name, (v, x) => ({ ...v, [name]: x }))));
});

test('the module-link email keeps its structure whatever the values', () => {
  const harmless = {
    participantName: 'Ana Diaz',
    moduleTitle: 'Module 1',
    activityTitle: 'Watch the video',
    moduleUrl: 'https://learn.example.test/m/1',
    projectName: 'Onboarding',
    eventTitle: 'Day one',
    organizationLogoUrl: 'https://files.example.test/logo.png'
  };
  check('moduleLink', generateModuleLinkTemplate, harmless, ['participantName', 'moduleTitle', 'activityTitle', 'eventTitle'].map(name => field(name, (v, x) => ({ ...v, [name]: x }))),
    ['moduleUrl', 'organizationLogoUrl'].map(name => field(name, (v, x) => ({ ...v, [name]: x }))));
  checkLinkEscaping('moduleLink', generateModuleLinkTemplate, harmless, ['moduleUrl', 'organizationLogoUrl'].map(name => field(name, (v, x) => ({ ...v, [name]: x }))));
});
