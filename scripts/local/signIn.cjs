// Loaded before the dev server by `npm run local`, and by nothing else. The made-up person of the picture check
// gets an account id that the owner console accepts, then the picture check's stand-in for the sign-in service is
// loaded: it answers for that person, refuses production and any database that isn't on this computer, and keeps
// the app from reaching anything outside it.
const madeUp = require('../../tests/pictures/madeUp.cjs');

madeUp.PERSON.id = 'user_localadmin01';
require('../../tests/pictures/signInStandIn.cjs');
