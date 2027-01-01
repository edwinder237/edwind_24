/**
 * The trainer schedule as a PDF, made in memory with react-pdf: no browser.
 *
 * It shows what the email shows (scheduleDaysOf and scheduleGroupsOf are
 * shared with it), laid out like the printed email: logo, title, groups in
 * columns, then one block per day with its date, events and focus. Sizes are
 * the email's, printed at 70% on A4 as before.
 *
 * The font is Liberation Sans (SIL Open Font License, in ./fonts), read from
 * disk, never fetched. A character the font lacks becomes a neutral sign.
 * Nothing is loaded from an address: the logo comes in as data, from the
 * organization's own storage (see pdfImages.js).
 *
 * Server only.
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import React from 'react';
import { Document, Font, Image, Page, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { scheduleDaysOf, scheduleGroupsOf, scheduleLabels, timezoneLabel } from './trainerScheduleHtml.js';
import { fontCoverage, printableText } from './fontCoverage.js';
import { DEFAULT_TIME_ZONE } from '../constants.js';

const h = React.createElement;

/** Where the font files are kept, from the app's root (next.config.js ships them with the route). */
export const FONT_FOLDER = path.join('src', 'lib', 'projects', 'fonts');
const FAMILY = 'Liberation Sans';

/** The email's pixels, printed at 70%, in PDF points. */
const PX = 0.7 * 0.75;
const px = (value) => value * PX;
const MM = 72 / 25.4;

/** The page's height for content, in points (A4 less the page's own top and bottom space). */
const CONTENT_HEIGHT = 841.89 - 2 * (10 * MM + px(15));

/**
 * Whether a day surely fits on one page: a generous estimate of its height (every event and the
 * focus taking two lines). A day that may not fit is allowed to run over the pages.
 */
function fitsOnAPage(day) {
  const line = (size, height = 1.4) => px(size) * height;
  const events = day.events.length * (2 * line(14) + px(3));
  const focusLines = Math.ceil(String(day.focus || '').length / 40) + 2;
  const focus = focusLines * line(14) + px(20);
  const date = line(14, 1.5) * 2 + line(28, 1.2) + px(20);
  const rule = px(5 + 5) + px(5 + 20);
  return rule + Math.max(events + line(14) + px(25), focus, date) < CONTENT_HEIGHT * 0.9;
}

/** Images react-pdf can place: PNG and JPEG, as data. */
const PLACEABLE_IMAGE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

let fontReady = null;
/** Registers the font once and reads which characters it has. */
function prepareFont(root = process.cwd()) {
  if (fontReady) return fontReady;
  const regular = path.join(root, FONT_FOLDER, 'LiberationSans-Regular.ttf');
  const bold = path.join(root, FONT_FOLDER, 'LiberationSans-Bold.ttf');
  // Both files must be there; a missing font is a failure, not a quiet fallback
  const covers = fontCoverage(readFileSync(regular));
  const coversBold = fontCoverage(readFileSync(bold));
  Font.register({ family: FAMILY, fonts: [{ src: regular }, { src: bold, fontWeight: 'bold' }] });
  // Words are not split with hyphens, as in the email
  Font.registerHyphenationCallback((word) => [word]);
  fontReady = { covers: (codePoint) => covers(codePoint) && coversBold(codePoint) };
  return fontReady;
}

const COLOR = { text: '#000000', heading: '#2d2d2d', red: '#cc0a0a', time: '#666666', muted: '#999999', zone: '#888888', rule: '#2D2D2D' };

const styles = {
  page: {
    fontFamily: FAMILY,
    color: COLOR.text,
    paddingTop: 10 * MM + px(15),
    paddingBottom: 10 * MM + px(15),
    // The printed email filled the page's width: its side margins came from its own cells
    paddingHorizontal: 0,
    backgroundColor: '#ffffff'
  },
  logoRow: { paddingTop: px(15), paddingBottom: px(10), paddingHorizontal: px(20), flexDirection: 'row' },
  logo: { maxWidth: px(225), maxHeight: px(100), objectFit: 'contain' },
  titleRow: { paddingTop: px(45 + 5), paddingBottom: px(25 + 5), paddingHorizontal: px(5 + 30) },
  title: { fontSize: px(20), fontWeight: 'bold', textAlign: 'center', color: COLOR.heading, lineHeight: 1.2 },
  groupRow: { flexDirection: 'row' },
  groupName: { fontSize: px(20), fontWeight: 'bold', textAlign: 'center', lineHeight: 1.2, paddingTop: px(10), paddingBottom: px(5), paddingHorizontal: px(5) },
  groupList: { paddingLeft: px(60 + 20), paddingRight: px(10), paddingBottom: px(15) },
  groupPerson: { flexDirection: 'row', fontSize: px(14), lineHeight: 1.2 },
  bullet: { width: px(14), marginLeft: px(-14) },
  ruleRow: { paddingTop: px(5 + 5), paddingBottom: px(5 + 20), paddingHorizontal: px(15) },
  // The browser drew the email's 1px rule at least one dot wide: 0.75pt looks the same
  rule: { borderTopWidth: 0.75, borderTopColor: COLOR.rule, borderTopStyle: 'solid' },
  dayRow: { flexDirection: 'row' },
  dateCell: { paddingVertical: px(10), paddingHorizontal: px(5), alignItems: 'center' },
  month: { fontSize: px(14), lineHeight: 1.5, color: COLOR.heading },
  dayNumber: { fontSize: px(28), fontWeight: 'bold', lineHeight: 1.2, color: COLOR.heading },
  dayName: { fontSize: px(14), lineHeight: 1.5, color: COLOR.heading },
  scheduleCell: { paddingTop: px(10), paddingBottom: px(10), paddingRight: px(10), paddingLeft: px(15) },
  scheduleHeading: { fontSize: px(14), marginBottom: px(5) },
  scheduleLabel: { fontWeight: 'bold', color: COLOR.red },
  zone: { fontSize: px(12), color: COLOR.zone },
  event: { fontSize: px(14), lineHeight: 1.4, marginBottom: px(3) },
  time: { fontSize: px(13), color: COLOR.time },
  withNames: { fontSize: px(12), color: COLOR.muted },
  focusCell: { padding: px(10), alignItems: 'center' },
  focusLabel: { fontSize: px(14), fontWeight: 'bold', marginBottom: px(5), textAlign: 'center' },
  focusText: { fontSize: px(14), lineHeight: 1.4, textAlign: 'center' }
};

/**
 * The schedule's PDF document (a react-pdf element), from the same values as the email.
 * @param {Object} params - As buildTrainerScheduleHtml, with logoData in place of organizationLogoUrl
 * @param {string|null} [params.logoData] - The organization's own logo as a PNG or JPEG data address
 * @param {(codePoint: number) => boolean} params.covers - Which characters the font draws
 */
export function trainerScheduleDocument({ projectTitle, projectGroups = [], events = [], dailyFocusData = {}, logoData = null, showLogo = true, showFocusOfDay = true, showTimezone = true, timezone = DEFAULT_TIME_ZONE, language = 'en', covers }) {
  const t = scheduleLabels(language);
  const say = (text) => printableText(text, covers);
  const groups = scheduleGroupsOf(projectGroups);
  const days = events.length > 0 ? scheduleDaysOf({ events, timezone, language, dailyFocusData }) : [];
  const logo = showLogo && typeof logoData === 'string' && PLACEABLE_IMAGE.test(logoData) ? logoData : null;

  const groupRows = [];
  for (let i = 0; i < groups.length; i += 4) groupRows.push(groups.slice(i, i + 4));

  const groupColumn = (group, width) => h(View, { key: group.name + width, style: { width } },
    h(Text, { style: styles.groupName }, say(group.name)),
    h(View, { style: styles.groupList },
      ...(group.participants.length > 0 ? group.participants : [t.noParticipants]).map((name, index) =>
        h(View, { key: index, style: styles.groupPerson, wrap: false },
          h(Text, { style: styles.bullet }, '\u2022'),
          h(Text, null, say(name))))));

  // A day stays on one page when it fits there. A day taller than a page runs over the pages, one
  // whole event at a time: squeezed onto one page its lines would overlap. Its rule and first lines
  // never stay alone at the foot of a page.
  const dayBlock = (day) => h(View, { key: day.dateKey, wrap: !fitsOnAPage(day) },
    h(View, { style: styles.ruleRow, minPresenceAhead: 80 }, h(View, { style: styles.rule })),
    h(View, { style: styles.dayRow },
      h(View, { style: [styles.dateCell, { width: '25%' }] },
        h(Text, { style: styles.month }, say(day.month)),
        h(Text, { style: styles.dayNumber }, day.day),
        h(Text, { style: styles.dayName }, say(day.dayName))),
      h(View, { style: [styles.scheduleCell, { width: showFocusOfDay ? '50%' : '75%' }] },
        h(Text, { style: styles.scheduleHeading },
          h(Text, { style: styles.scheduleLabel }, say(t.schedule)),
          showTimezone ? h(Text, { style: styles.zone }, ` (${say(timezoneLabel(timezone, events))})`) : null),
        ...day.events.map((event, index) => h(Text, { key: index, style: styles.event, wrap: false },
          h(Text, { style: styles.time }, event.timeRange),
          ` ${say(event.title)}`,
          event.withNames.length > 0 ? h(Text, { style: styles.withNames }, ` with: ${say(event.withNames.join(', '))}`) : null))),
      showFocusOfDay ? h(View, { style: [styles.focusCell, { width: '25%' }] },
        day.focus ? h(Text, { style: styles.focusLabel }, say(t.focusOfTheDay)) : null,
        day.focus ? h(Text, { style: styles.focusText }, say(day.focus)) : null) : null));

  return h(Document, { title: say(projectTitle), creator: 'EDWIND', producer: 'EDWIND' },
    h(Page, { size: 'A4', style: styles.page, wrap: true },
      logo ? h(View, { style: styles.logoRow }, h(Image, { src: logo, style: styles.logo })) : null,
      h(View, { style: styles.titleRow }, h(Text, { style: styles.title }, say(projectTitle))),
      ...groupRows.map((row, index) => h(View, { key: `groups-${index}`, style: styles.groupRow },
        ...row.map((group) => groupColumn(group, `${Math.floor(100 / row.length)}%`)))),
      ...days.map(dayBlock)));
}

/**
 * The trainer schedule as PDF bytes.
 * @param {Object} params - See trainerScheduleDocument; covers is filled in
 * @returns {Promise<Buffer>}
 */
export async function renderTrainerSchedulePdf(params) {
  const { covers } = prepareFont();
  return renderToBuffer(trainerScheduleDocument({ ...params, covers }));
}
