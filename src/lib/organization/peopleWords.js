/** What the windows of the owner console say about the people of an organization, before the click and after. */

const people = (number) => `${number} ${number === 1 ? 'person' : 'people'}`;
const admins = (number) => `${number} platform ${number === 1 ? 'admin' : 'admins'}`;

/** @param {{go: number, elsewhere: number, platformAdmins: number}} counts - From countPeople */
export const whenOffLines = ({ go, elsewhere, platformAdmins }) => [
  go > 0 ? `Switch off ${people(go)}: they lose app access immediately` : 'Switch off nobody',
  elsewhere > 0 && `Leave ${people(elsewhere)} switched on, who also belong to another active organization`,
  platformAdmins > 0 && `Leave ${admins(platformAdmins)} switched on`
].filter(Boolean);

/** @param {{go: number, elsewhere: number, platformAdmins: number}} counts - From countPeople */
export const whenDeletedLines = ({ go, elsewhere, platformAdmins }) => [
  go > 0 ? `${people(go)} and their data` : 'No person',
  elsewhere > 0 && `The membership of ${people(elsewhere)}, who also belong to another organization and keep their account`,
  platformAdmins > 0 && `The membership of ${admins(platformAdmins)}, who keep their account`
].filter(Boolean);

/** After the click: "5 people switched off, 2 stayed." */
export const outcome = (done, stayed, what) => `${people(done)} ${what}${stayed > 0 ? `, ${stayed} stayed` : ''}.`;
