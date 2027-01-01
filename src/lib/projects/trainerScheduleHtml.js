/**
 * The trainer schedule as an HTML page.
 *
 * No database access and no network: the caller passes in the project's own
 * records. Every value shown is escaped. The unit tests read this module
 * directly.
 */

import { formatInTimeZone } from 'date-fns-tz';
import { escapeHtml, escapeHtmlWithBreaks, safeHttpUrl } from '../email/safeHtml.js';
import { DEFAULT_TIME_ZONE } from '../constants.js';

/** Longest text kept for one day's focus. */
export const DAILY_FOCUS_MAX_LENGTH = 2000;

/** Languages the schedule can be written in. */
export const SCHEDULE_LANGUAGES = ['en', 'fr'];

// Translations for schedule labels
const TRANSLATIONS = {
  en: {
    trainingGroups: 'Training Groups',
    noGroupsConfigured: 'No groups configured',
    noParticipants: 'No participants',
    schedule: 'Schedule',
    focusOfTheDay: 'Focus of the day',
    availableOnTrainingDay: 'Available on training day',
    individualParticipants: 'Individual',
    // Day names
    monday: 'MONDAY',
    tuesday: 'TUESDAY',
    wednesday: 'WEDNESDAY',
    thursday: 'THURSDAY',
    friday: 'FRIDAY',
    saturday: 'SATURDAY',
    sunday: 'SUNDAY',
    // Month abbreviations
    jan: 'JAN', feb: 'FEB', mar: 'MAR', apr: 'APR', may: 'MAY', jun: 'JUN',
    jul: 'JUL', aug: 'AUG', sep: 'SEP', oct: 'OCT', nov: 'NOV', dec: 'DEC'
  },
  fr: {
    trainingGroups: 'Groupes de formation',
    noGroupsConfigured: 'Aucun groupe configuré',
    noParticipants: 'Aucun participant',
    schedule: 'Horaire',
    focusOfTheDay: 'Focus du jour',
    availableOnTrainingDay: 'Disponible le jour de la formation',
    individualParticipants: 'Individuel',
    // Day names
    monday: 'LUNDI',
    tuesday: 'MARDI',
    wednesday: 'MERCREDI',
    thursday: 'JEUDI',
    friday: 'VENDREDI',
    saturday: 'SAMEDI',
    sunday: 'DIMANCHE',
    // Month abbreviations
    jan: 'JAN', feb: 'FÉV', mar: 'MAR', apr: 'AVR', may: 'MAI', jun: 'JUIN',
    jul: 'JUIL', aug: 'AOÛT', sep: 'SEP', oct: 'OCT', nov: 'NOV', dec: 'DÉC'
  }
};

// Helper to get translations for a language
function getTranslations(language = 'en') {
  return TRANSLATIONS[language] || TRANSLATIONS.en;
}

// Helper to translate day name
function translateDayName(englishDayName, language = 'en') {
  const dayMap = {
    'SUNDAY': 'sunday',
    'MONDAY': 'monday',
    'TUESDAY': 'tuesday',
    'WEDNESDAY': 'wednesday',
    'THURSDAY': 'thursday',
    'FRIDAY': 'friday',
    'SATURDAY': 'saturday'
  };
  const key = dayMap[englishDayName.toUpperCase()];
  const t = getTranslations(language);
  return key ? t[key] : englishDayName;
}

// Helper to translate month abbreviation
function translateMonth(englishMonth, language = 'en') {
  const monthMap = {
    'JAN': 'jan', 'FEB': 'feb', 'MAR': 'mar', 'APR': 'apr', 'MAY': 'may', 'JUN': 'jun',
    'JUL': 'jul', 'AUG': 'aug', 'SEP': 'sep', 'OCT': 'oct', 'NOV': 'nov', 'DEC': 'dec'
  };
  const key = monthMap[englishMonth.toUpperCase()];
  const t = getTranslations(language);
  return key ? t[key] : englishMonth;
}

// The zone's offset on a day, e.g. "GMT-4" or "GMT+5:30" ('' when the zone is unknown). One formatter per zone
function offsetsIn(timezone) {
  let format;
  try {
    format = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'shortOffset' });
  } catch {
    return () => '';
  }
  return (date) => format.formatToParts(date).find(p => p.type === 'timeZoneName')?.value ?? '';
}

function getDefaultProfessionalTemplate() {
  return `<!DOCTYPE html>
<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" lang="en">

<head>
    <title></title>
    <meta http-equiv="Content-Type" content="text/html; charset=utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch><o:AllowPNG/></o:OfficeDocumentSettings></xml><![endif]-->
    <!--[if !mso]><!-->
    <link href="https://fonts.googleapis.com/css?family=Abril+Fatface" rel="stylesheet" type="text/css">
    <link href="https://fonts.googleapis.com/css?family=Droid+Serif" rel="stylesheet" type="text/css">
    <link href="https://fonts.googleapis.com/css?family=Ubuntu" rel="stylesheet" type="text/css">
    <!--<![endif]-->
    <style>
        * {
            box-sizing: border-box;
        }

        body {
            margin: 0;
            padding: 0;
        }

        a[x-apple-data-detectors] {
            color: inherit !important;
            text-decoration: inherit !important;
        }

        #MessageViewBody a {
            color: inherit;
            text-decoration: none;
        }

        p {
            line-height: inherit
        }

        .desktop_hide,
        .desktop_hide table {
            mso-hide: all;
            display: none;
            max-height: 0px;
            overflow: hidden;
        }

        @media (max-width:920px) {

            .image_block img.big,
            .row-content {
                width: 100% !important;
            }

            .mobile_hide {
                display: none;
            }

            .stack .column {
                width: 100%;
                display: block;
            }

            .mobile_hide {
                min-height: 0;
                max-height: 0;
                max-width: 0;
                overflow: hidden;
                font-size: 0px;
            }

            .desktop_hide,
            .desktop_hide table {
                display: table !important;
                max-height: none !important;
            }
        }
    </style>
</head>
<body>
  <div>
    <br>
    <br>
  </div>
<div style="background-color: #ebebeb; margin: 0; padding: 0; -webkit-text-size-adjust: none; text-size-adjust: none;">
    <table class="nl-container" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: #ebebeb;">
        <tbody>
            <tr>
                <td>
                    <table class="row row-1" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                        <tbody>
                            <tr>
                                <td>
                                    <table class="row-content stack" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; color: #000000; width: 900px;" width="900">
                                        <tbody>
                                            <tr>
                                                <td class="column column-1" width="100%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; vertical-align: top; padding-top: 15px; padding-bottom: 0px; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                    <table class="image_block block-1" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                        <tr>
                                                            <td class="pad" style="width:100%;padding-right:0px;padding-left:0px;">
                                                                <div class="alignment" align="center" style="line-height:10px"><img class="big" src="https://d1oco4z2z1fhwp.cloudfront.net/templates/default/1646/top_background.png" style="display: block; height: auto; border: 0; width: 900px; max-width: 100%;" width="900" alt="Alternate text" title="Alternate text"></div>
                                                            </td>
                                                        </tr>
                                                    </table>
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    <table class="row row-2" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                        <tbody>
                            <tr>
                                <td>
                                    <table class="row-content stack" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: #ffffff; color: #000000; width: 900px;" width="900">
                                        <tbody>
                                            <tr>
                                                <td class="column column-1" width="100%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; vertical-align: top; padding-top: 0px; padding-bottom: 0px; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                    <table class="image_block block-1" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                        <tr>
                                                            <td class="pad" style="width:100%;padding-right:20px;padding-left:20px;padding-top:15px;padding-bottom:10px;">
                                                                <div class="alignment" align="left" style="line-height:10px">{{organizationLogo}}</div>
                                                            </td>
                                                        </tr>
                                                    </table>
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    <table class="row row-3" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                        <tbody>
                            <tr>
                                <td>
                                    <table class="row-content stack" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: #ffffff; color: #000000; width: 900px;" width="900">
                                        <tbody>
                                            <tr>
                                                <td class="column column-1" width="100%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; padding-left: 5px; padding-right: 5px; vertical-align: top; padding-top: 45px; padding-bottom: 25px; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                    <table class="text_block block-1" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                        <tr>
                                                            <td class="pad" style="padding-bottom:5px;padding-left:30px;padding-right:30px;padding-top:5px;">
                                                                <div style="font-family: sans-serif">
                                                                    <div class style="font-size: 12px; mso-line-height-alt: 14.399999999999999px; color: #2d2d2d; line-height: 1.2; font-family: Ubuntu, Tahoma, Verdana, Segoe, sans-serif;">
                                                                        <p style="margin: 0; font-size: 14px; text-align: center; mso-line-height-alt: 16.8px;"><span style="font-size:20px;"><strong>{{PROJECT_TITLE}}</strong></span></p>
                                                                    </div>
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    </table>
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                            </tr>
                        </tbody>
                    </table>

                    <!-- Groups Section -->
                    {{#GROUPS_SECTION}}
                    {{/GROUPS_SECTION}}

                    <!-- Schedule Days -->
                    {{#SCHEDULE_DAYS}}
                    {{/SCHEDULE_DAYS}}

                    <table class="row row-7" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                        <tbody>
                            <tr>
                                <td>
                                    <table class="row-content stack" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; color: #000000; width: 900px;" width="900">
                                        <tbody>
                                            <tr>
                                                <td class="column column-1" width="100%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; vertical-align: top; padding-top: 0px; padding-bottom: 15px; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                    <table class="image_block block-1" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                        <tr>
                                                            <td class="pad" style="width:100%;padding-right:0px;padding-left:0px;">
                                                                <div class="alignment" align="center" style="line-height:10px"><img class="big" src="https://d1oco4z2z1fhwp.cloudfront.net/templates/default/1646/bottom_background.png" style="display: block; height: auto; border: 0; width: 900px; max-width: 100%;" width="900" alt="Alternate text" title="Alternate text"></div>
                                                            </td>
                                                        </tr>
                                                    </table>
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
            </tr>
        </tbody>
    </table>
</td>
</tr>
</tbody>
</table>
</div>
</body>

</html>`;
}

/** The schedule's labels in its language (English when the language isn't one of ours). */
export function scheduleLabels(language = 'en') {
  return getTranslations(language);
}

/**
 * The time zone as the schedule shows it, e.g. "America/Toronto GMT-4": the offset of the sessions' own days,
 * not of the day it is sent. When the sessions fall on both sides of a change of the clocks (or there are none),
 * the zone's name alone. The mail and the PDF both show this.
 */
export function timezoneLabel(timezone, events = []) {
  const name = timezone.replace(/_/g, ' ');
  const offsetOn = offsetsIn(timezone);
  const offsets = new Set(events.filter(evt => evt?.start).map(evt => offsetOn(new Date(evt.start))));
  const [offset] = offsets;
  return offsets.size === 1 && offset ? `${name} ${offset}` : name;
}

/**
 * The schedule's days in order, as plain values: the date in the schedule's
 * language, each event's time, title and who it is with, and the day's focus.
 * The email and the PDF both show these. Nothing is escaped here.
 */
export function scheduleDaysOf({ events = [], timezone = DEFAULT_TIME_ZONE, language = 'en', dailyFocusData = {} }) {
  const focusByDay = dailyFocusData && typeof dailyFocusData === 'object' ? dailyFocusData : {};
  const focusFor = dateKey => (typeof focusByDay[dateKey] === 'string' ? focusByDay[dateKey].slice(0, DAILY_FOCUS_MAX_LENGTH) : '');

  // Group events by date (using timezone-aware date)
  const eventsByDate = events.reduce((acc, evt) => {
    const date = formatInTimeZone(new Date(evt.start), timezone, 'yyyy-MM-dd');
    if (!acc[date]) acc[date] = [];
    acc[date].push(evt);
    return acc;
  }, {});

  return Object.keys(eventsByDate).sort().map(dateKey => {
    // The day is known already, so it is only written out: read and printed in UTC it stays the same one
    const date = new Date(dateKey);
    // Sort events by start time
    const sortedDayEvents = eventsByDate[dateKey].sort((a, b) => new Date(a.start) - new Date(b.start));
    return {
      dateKey,
      month: translateMonth(formatInTimeZone(date, 'UTC', 'MMM').toUpperCase(), language),
      day: formatInTimeZone(date, 'UTC', 'dd'),
      dayName: translateDayName(formatInTimeZone(date, 'UTC', 'EEEE').toUpperCase(), language),
      focus: focusFor(dateKey),
      events: sortedDayEvents.map(evt => {
        const startTime = formatInTimeZone(new Date(evt.start), timezone, 'HH:mm');
        const endTime = evt.end ? formatInTimeZone(new Date(evt.end), timezone, 'HH:mm') : null;
        const groupNames = (evt.event_groups || []).map(eg => eg.groups?.groupName).filter(Boolean);
        const individualNames = (evt.event_attendees || [])
          .filter(a => a.attendanceType === 'individual')
          .map(a => {
            const p = a.enrollee?.participant;
            return p?.firstName && p?.lastName ? `${p.firstName} ${p.lastName}` : p?.email || null;
          })
          .filter(Boolean);
        return {
          timeRange: endTime ? `${startTime}–${endTime}` : startTime,
          title: evt.title,
          withNames: [...groupNames, ...individualNames]
        };
      })
    };
  });
}

/** The project's groups as plain values: each group's name and the names of its people. */
export function scheduleGroupsOf(projectGroups = []) {
  return projectGroups.map((group, index) => ({
    name: group.groupName || `Group ${index + 1}`,
    participants: (group.participants || []).map(p => {
      const participantData = p.participant?.participant;
      return participantData?.firstName && participantData?.lastName
        ? `${participantData.firstName} ${participantData.lastName}`
        : participantData?.email || 'Unknown Participant';
    })
  }));
}

/**
 * Build the trainer schedule as HTML, for the preview and for the email.
 *
 * Everything it shows is passed in: the project's title, groups and logo, and
 * the events as they are stored. Every piece of text is escaped before it goes
 * into the page.
 *
 * @param {Object} params
 * @param {string} params.projectTitle
 * @param {Array} params.projectGroups - Groups with their participants
 * @param {string|null} params.organizationLogoUrl
 * @param {Array} params.events - Events of the project, as read from the database
 * @param {Object} [params.dailyFocusData] - Focus text per day (yyyy-MM-dd), from the sender
 * @returns {string}
 */
export function buildTrainerScheduleHtml({ projectTitle, projectGroups = [], organizationLogoUrl = null, events, dailyFocusData = {}, showLogo = true, showFocusOfDay = true, showTimezone = true, timezone = DEFAULT_TIME_ZONE, language = 'en' }) {
  let processedTemplate = getDefaultProfessionalTemplate();
  const t = getTranslations(language);
  const logoUrl = safeHttpUrl(organizationLogoUrl);

  if (!showLogo || !logoUrl) {
    // Without a logo of the organization itself, the row that holds it (row-2) goes
    processedTemplate = processedTemplate.replace(
      /<table class="row row-2"[^>]*>[\s\S]*?<\/table>\s*(?=<table class="row row-3")/gi,
      ''
    );
  } else {
    // The container is 225px wide, so the image should fit within that while maintaining aspect ratio
    processedTemplate = processedTemplate.replace(
      '{{organizationLogo}}',
      () => `<img src="${escapeHtml(logoUrl)}" style="display: block; height: auto; border: 0; max-width: 225px; max-height: 100px; width: auto; object-fit: contain;" alt="Organization Logo">`
    );
  }

  // Handle schedule days for summary template; without events the section stays empty
  let scheduleDaysHtml = '';
  if (events.length > 0) {
    scheduleDaysHtml = scheduleDaysOf({ events, timezone, language, dailyFocusData }).map(({ month, day, dayName, focus, events: sortedDayEvents }) => {
      // Calculate column widths based on whether Focus column is shown
      const dateColumnWidth = showFocusOfDay ? '25%' : '25%';
      const scheduleColumnWidth = showFocusOfDay ? '50%' : '75%';

      return `
                    <table class="row row-5" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                        <tbody>
                            <tr>
                                <td>
                                    <table class="row-content" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: #ffffff; color: #000000; width: 900px;" width="900">
                                        <tbody>
                                            <tr>
                                                <td class="column column-1" width="100%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; vertical-align: top; padding-top: 5px; padding-bottom: 20px; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                    <table class="divider_block block-1" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                        <tr>
                                                            <td class="pad" style="padding-bottom:5px;padding-left:15px;padding-right:15px;padding-top:5px;">
                                                                <div class="alignment" align="center">
                                                                    <table border="0" cellpadding="0" cellspacing="0" role="presentation" width="100%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                                                                        <tr>
                                                                            <td class="divider_inner" style="font-size: 1px; line-height: 1px; border-top: 1px solid #2D2D2D;"><span>&#8202;</span></td>
                                                                        </tr>
                                                                    </table>
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    </table>
                                                </td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                            </tr>
                        </tbody>
                    </table>

                    <table class="row row-6" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                        <tbody>
                            <tr>
                                <td>
                                    <table class="row-content" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: #ffffff; color: #000000; width: 900px;" width="900">
                                        <tbody>
                                            <tr valign="top" style="vertical-align: top;">
                                                <td width="${dateColumnWidth}" style="font-weight: 400; text-align: center; background-color: #ffffff; vertical-align: top; padding: 10px 5px 10px 5px;" valign="top" align="center">
                                                    <p style="margin: 0; font-size: 14px; line-height: 1.5; font-family: Ubuntu, Tahoma, Verdana, Segoe, sans-serif; color: #2d2d2d;">${month}</p>
                                                    <p style="margin: 0; font-size: 28px; font-weight: bold; line-height: 1.2; font-family: Ubuntu, Tahoma, Verdana, Segoe, sans-serif; color: #2d2d2d;">${day}</p>
                                                    <p style="margin: 0; font-size: 14px; line-height: 1.5; font-family: Ubuntu, Tahoma, Verdana, Segoe, sans-serif; color: #2d2d2d;">${dayName}</p>
                                                </td>
                                                <td width="${scheduleColumnWidth}" style="font-weight: 400; text-align: left; background-color: #ffffff; padding: 10px 10px 10px 15px; vertical-align: top;" valign="top">
                                                    <p style="margin: 0 0 5px 0; font-size: 14px; font-family: Ubuntu, Tahoma, Verdana, Segoe, sans-serif;"><span style="font-weight: bold; color: #cc0a0a;">${t.schedule}</span>${showTimezone ? ` <span style="color: #888; font-size: 12px;">(${escapeHtml(timezoneLabel(timezone, events))})</span>` : ''}</p>
                                                    ${sortedDayEvents.map(({ timeRange, title, withNames }) => {
                                                      const withLabel = withNames.length > 0 ? ` <span style="color: #999; font-size: 12px;">with: ${escapeHtml(withNames.join(', '))}</span>` : '';
                                                      return `<p style="margin: 0 0 3px 0; font-size: 14px; line-height: 1.4; font-family: Ubuntu, Tahoma, Verdana, Segoe, sans-serif; color: #000000;"><span style="color: #666; font-size: 13px;">${timeRange}</span> ${escapeHtml(title)}${withLabel}</p>`;
                                                    }).join('')}
                                                </td>
                                                ${showFocusOfDay ? `<td width="25%" style="font-weight: 400; text-align: center; background-color: #ffffff; padding: 10px; vertical-align: top;" valign="top">
                                                    <p style="margin: 0 0 5px 0; font-size: 14px; font-weight: bold; font-family: Ubuntu, Tahoma, Verdana, Segoe, sans-serif; color: #000000;">${t.focusOfTheDay}</p>
                                                    <p style="margin: 0; font-size: 14px; line-height: 1.4; font-family: Ubuntu, Tahoma, Verdana, Segoe, sans-serif; color: #000000;">${escapeHtmlWithBreaks(focus) || t.availableOnTrainingDay}</p>
                                                </td>` : ''}
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                            </tr>
                        </tbody>
                    </table>`;
    }).join('');

  }

  // Generate groups HTML with real project data - supports multiple rows (4 groups per row)
  const generateGroupsSection = () => {
    if (projectGroups.length === 0) {
      return '';
    }

    // Helper function to generate a single group column
    const generateGroupColumn = (group, index, columnWidth) => {
      const participantsList = group.participants.map(userName => {
        return `
                                                                <ul start="1" style="margin: 0; padding: 0; margin-left: 20px; list-style-type: revert; color: #000000; direction: ltr; font-family: 'Ubuntu', Tahoma, Verdana, Segoe, sans-serif; font-size: 14px; font-weight: 400; letter-spacing: 0px; line-height: 120%; text-align: left;">
                                                                    <li style="margin-bottom: 0px;">${escapeHtml(userName)}</li>
                                                                </ul>`;
      }).join('');

      return `
                                                <td class="column column-${(index % 4) + 1}" width="${columnWidth}%" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; font-weight: 400; text-align: left; vertical-align: top; border-top: 0px; border-right: 0px; border-bottom: 0px; border-left: 0px;">
                                                    <table class="paragraph_block block-2" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                        <tr>
                                                            <td class="pad" style="padding-bottom:5px;padding-left:5px;padding-right:5px;padding-top:10px;">
                                                                <div style="color:#000000;direction:ltr;font-family:'Ubuntu', Tahoma, Verdana, Segoe, sans-serif;font-size:20px;font-weight:400;letter-spacing:0px;line-height:120%;text-align:center;mso-line-height-alt:24px;">
                                                                    <p style="margin: 0;"><strong>${escapeHtml(group.name)}</strong></p>
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    </table>
                                                    <table class="list_block block-3" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; word-break: break-word;">
                                                        <tr>
                                                            <td class="pad" style="padding-bottom:15px;padding-left:60px;padding-right:10px;">
                                                                ${participantsList || `<ul start="1" style="margin: 0; padding: 0; margin-left: 20px; list-style-type: revert; color: #000000; direction: ltr; font-family: 'Ubuntu', Tahoma, Verdana, Segoe, sans-serif; font-size: 14px; font-weight: 400; letter-spacing: 0px; line-height: 120%; text-align: left;"><li style="margin-bottom: 0px;">${t.noParticipants}</li></ul>`}
                                                            </td>
                                                        </tr>
                                                    </table>
                                                </td>`;
    };

    // Split groups into rows of 4
    const groupsPerRow = 4;
    const rows = [];
    const groups = scheduleGroupsOf(projectGroups);
    for (let i = 0; i < groups.length; i += groupsPerRow) {
      rows.push(groups.slice(i, i + groupsPerRow));
    }

    // Generate all rows
    return rows.map((rowGroups, rowIndex) => {
      const columnWidth = Math.floor(100 / Math.min(rowGroups.length, groupsPerRow));
      const groupColumns = rowGroups.map((group, colIndex) =>
        generateGroupColumn(group, rowIndex * groupsPerRow + colIndex, columnWidth)
      ).join('');

      return `
                    <table class="row row-4-${rowIndex}" align="center" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt;">
                        <tbody>
                            <tr>
                                <td>
                                    <table class="row-content stack" align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="mso-table-lspace: 0pt; mso-table-rspace: 0pt; background-color: #ffffff; color: #000000; width: 900px;" width="900">
                                        <tbody>
                                            <tr>
                                                ${groupColumns}
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                            </tr>
                        </tbody>
                    </table>`;
    }).join('');
  };

  const fullGroupsSection = generateGroupsSection();

  // The template's own markers are filled in one pass, so text that looks like a marker
  // (in a title, a group or a focus) is shown as written and never filled in itself
  const TEMPLATE_MARKERS = /{{PROJECT_TITLE}}|{{#(SCHEDULE_DAYS|GROUPS_SECTION)}}.*?{{\/\1}}/gs;
  const sections = { SCHEDULE_DAYS: scheduleDaysHtml, GROUPS_SECTION: fullGroupsSection };
  return processedTemplate.replace(TEMPLATE_MARKERS, (marker, section) => (section ? sections[section] : escapeHtml(projectTitle)));
}
