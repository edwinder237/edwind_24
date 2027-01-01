// On the host, the build says which settings are missing, by name. It stops when the app can't work without one of
// them, so that the version that is live stays live. When this check itself fails, the build goes on.
// next.config.js runs it once when a production build starts on the host, whichever bundler builds; the host's
// build script (scripts/vercel-build.sh) can run it first, before anything else: `node scripts/check-settings.js`.

function checkSettings(env = process.env) {
  let needed = [];
  try {
    const { describeSettings, missingSettings } = require('../src/lib/environment.js');
    console.log(describeSettings(env));
    needed = missingSettings(env).always;
  } catch (error) {
    console.log('Settings: could not be checked');
  }
  if (needed.length > 0) throw new Error(`Settings: the build stops here. Set ${needed.join(', ')} on the host, then deploy again. What is live stays live`);
}

let checked = false;

/** Only a build on the host is checked; once, however often the build loads its settings */
function checkSettingsOnTheHost(env = process.env) {
  if (env.VERCEL_ENV !== 'production' || checked) return;
  checkSettings(env);
  checked = true;
}

/** For the tests: a new build */
function forgetCheck() {
  checked = false;
}

module.exports = { checkSettings, checkSettingsOnTheHost, forgetCheck };

if (require.main === module) {
  try {
    checkSettingsOnTheHost();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
