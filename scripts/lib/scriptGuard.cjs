/**
 * Shared rules for the scripts in scripts/.
 *
 * - Inputs come from the command line (--name=value), never from values
 *   written into a script.
 * - A script that changes data runs only when the operator names the
 *   database host it is about to change: --confirm-host=<host>. Running
 *   against the wrong database (production by accident) therefore stops
 *   before anything is read or written.
 * - Scripts use the app's shared Prisma client (src/lib/prisma.js), so the
 *   app's rules such as soft delete apply, and never call $disconnect: the
 *   process ends with process.exit instead.
 *
 * CommonJS, so both require() and import can load it.
 */

/**
 * Reads --name=value and --flag arguments.
 * @param {string[]} [argv]
 * @returns {Object<string, string|true>}
 */
function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (const item of argv) {
    const match = /^--([a-z0-9-]+)(?:=(.*))?$/i.exec(item);
    if (match) {
      args[match[1]] = match[2] === undefined ? true : match[2];
    }
  }
  return args;
}

/**
 * The database a script would use, from DATABASE_URL, without credentials.
 * @param {Object} [env]
 * @returns {{ host: string, database: string } | null}
 */
function databaseTarget(env = process.env) {
  const url = env.DATABASE_URL;
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname) return null;
    return { host: parsed.hostname, database: parsed.pathname.replace(/^\//, '') };
  } catch {
    return null;
  }
}

/**
 * Decides whether a script that changes data may run.
 * @param {Object} [input]
 * @param {Object} [input.args] - From parseArgs
 * @param {Object} [input.env]
 * @returns {{ ok: true, target: { host: string, database: string } } | { ok: false, message: string }}
 */
function checkWriteTarget({ args = parseArgs(), env = process.env } = {}) {
  const target = databaseTarget(env);
  if (!target) {
    return { ok: false, message: 'DATABASE_URL is not set, or is not a valid database address.' };
  }
  if (args['confirm-host'] !== target.host) {
    return {
      ok: false,
      message:
        `This script changes data in the database at ${target.host}${target.database ? `/${target.database}` : ''}.\n` +
        `Nothing was done. If that is the database you mean, run it again with:\n` +
        `  --confirm-host=${target.host}`,
    };
  }
  return { ok: true, target };
}

/**
 * Stops the process unless the operator confirmed the database host.
 * Call it before the script reads or writes anything.
 */
function guardWrites() {
  const result = checkWriteTarget();
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(`Database: ${result.target.host}${result.target.database ? `/${result.target.database}` : ''} (confirmed)`);
}

/**
 * A required --name=value input, or stop with how to give it.
 * @param {string} name
 * @param {string} description - What the value is, for the message
 * @param {Object} [args]
 * @returns {string}
 */
function requireArg(name, description, args = parseArgs()) {
  const value = args[name];
  if (typeof value !== 'string' || value.trim() === '') {
    console.error(`Missing input: --${name}=<${description}>`);
    process.exit(1);
  }
  return value.trim();
}

/**
 * The app's shared Prisma client.
 * @returns {import('@prisma/client').PrismaClient}
 */
function getPrisma() {
  const loaded = require('../../src/lib/prisma.js');
  return loaded.default || loaded;
}

/**
 * Runs a script's main function, then ends the process with its outcome.
 * @param {() => Promise<void>} main
 */
function run(main) {
  Promise.resolve()
    .then(main)
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(`Failed: ${error && error.message ? error.message : error}`);
      process.exit(1);
    });
}

module.exports = { parseArgs, databaseTarget, checkWriteTarget, guardWrites, requireArg, getPrisma, run };
