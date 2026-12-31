// Everything the picture check makes up: the moment, the person signed in and
// the values the app wants at start. None of it is a real key or a real person.
const START = Date.parse('2027-01-01T15:07:00Z');

/** Makes the clock start at `start`. Used while the data is made and, sent to the browser, in every page. */
function fixClock(start) {
  const RealDate = Date;
  const shift = start - RealDate.now();
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      if (args.length) super(...args);
      else super(RealDate.now() + shift);
    }

    static now() {
      return RealDate.now() + shift;
    }
  };
}

const PERSON = { id: 'user_local', email: 'local.admin@example.test' };
const ORGANIZATION = { id: 'org_local', name: 'EDWIND Learning Organization' };

const APP_VALUES = {
  TZ: 'UTC',
  NEXT_TELEMETRY_DISABLED: '1',
  WORKOS_API_KEY: 'made-up-for-the-picture-check-not-a-key-0000',
  WORKOS_CLIENT_ID: 'client_local',
  WORKOS_COOKIE_PASSWORD: 'made-up-for-the-picture-check-not-a-password-0000',
  ENCRYPTION_SECRET: 'made-up-for-the-picture-check-not-a-secret-0000',
  STRIPE_SECRET_KEY: 'made-up-not-a-key',
  RESEND_API_KEY: 'made-up-not-a-key'
};

module.exports = { START, fixClock, PERSON, ORGANIZATION, APP_VALUES };
