// Runs after "next build", in "npm run build" (so in the pull-request check and in the host's build).
// The host packs each function from the file list the build writes next to it (.nft.json). A file left out of
// that list passes the build and fails only on the live site: so a few functions must hold the files they can't
// work without, and no function may hold a source map. When one doesn't, the build stops: what is live stays live.
// Names only: it prints no file's content.
const fs = require('fs');
const path = require('path');

const PRISMA = [
  ['the database client', /\/@prisma\/client\/runtime\/library\.js$/],
  ['the database engine', /\/\.prisma\/client\/(lib)?query_engine[-\w.]*\.(so|dylib|dll)\.node$/]
];

// Each with what it must hold: a list of [what, pattern], or several lists of which one must hold (a bundler each)
const FUNCTIONS = {
  'pages/api/rooms.js': [PRISMA],
  'pages/api/participants/updateParticipant.js': [PRISMA],
  'pages/api/projects/trainer-schedule.js': [
    PRISMA,
    [
      ['the PDF font', /^src\/lib\/projects\/fonts\/LiberationSans-Regular\.ttf$/],
      ['the PDF bold font', /^src\/lib\/projects\/fonts\/LiberationSans-Bold\.ttf$/]
    ],
    {
      webpack: [['the PDF worker', /^\.next\/server\/chunks\/schedule-pdf-worker\.js$/]],
      turbopack: [
        ['the PDF worker', /^\.next\/server\/assets\/pdfWorker\.[-\w.]+\.js$/],
        ['the PDF worker\'s code', /^\.next\/server\/chunks\/\[worker thread\]-src_lib_projects_pdfWorker_[-\w.]+\.js$/]
      ]
    }
  ]
};

const toPosix = (file) => file.split(path.sep).join('/');

/** The files one function holds, from the project's folder, and those of them that aren't there */
function traced(root, traceFile) {
  const base = path.dirname(traceFile);
  const { files } = JSON.parse(fs.readFileSync(traceFile, 'utf8'));
  return files.map((file) => toPosix(path.relative(root, path.resolve(base, file))));
}

function allTraces(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.nft.json'))
    .map((entry) => path.join(entry.parentPath ?? entry.path, entry.name));
}

/**
 * What is wrong with the functions a build made, in plain words. Empty when nothing is.
 * @param {string} root - the project's folder, holding .next
 */
function checkFunctions(root = process.cwd()) {
  const problems = [];
  const next = path.join(root, '.next');
  const held = (files, [what, pattern]) => files.some((file) => pattern.test(file) && fs.existsSync(path.join(root, file)));

  for (const [fn, needs] of Object.entries(FUNCTIONS)) {
    const traceFile = path.join(next, 'server', `${fn}.nft.json`);
    if (!fs.existsSync(traceFile)) { problems.push(`${fn}: the build wrote no file list`); continue; }
    const files = traced(root, traceFile);
    for (const need of needs) {
      if (Array.isArray(need)) {
        for (const item of need) if (!held(files, item)) problems.push(`${fn}: ${item[0]} is missing`);
      } else if (!Object.values(need).some((items) => items.every((item) => held(files, item)))) {
        const shortOf = Object.entries(need).map(([bundler, items]) => `${bundler}: ${items.filter((item) => !held(files, item)).map(([what]) => what).join(', ')}`);
        problems.push(`${fn}: missing (${shortOf.join('; ')})`);
      }
    }
  }

  const traces = allTraces(next);
  if (traces.length === 0) problems.push('the build wrote no file lists');
  const maps = new Set();
  for (const traceFile of traces) for (const file of traced(root, traceFile)) if (file.endsWith('.map')) maps.add(toPosix(path.relative(next, traceFile)));
  if (maps.size > 0) problems.push(`source maps in ${maps.size} function(s), such as ${[...maps].slice(0, 3).join(', ')}`);
  return problems;
}

module.exports = { checkFunctions, FUNCTIONS };

if (require.main === module) {
  const problems = checkFunctions();
  if (problems.length > 0) {
    console.error(['Functions: the build stops here. What is live stays live.', ...problems.map((problem) => `  ${problem}`)].join('\n'));
    process.exit(1);
  }
  console.log(`Functions: the files they need are there, and no source map (${Object.keys(FUNCTIONS).length} checked, ${allTraces(path.join(process.cwd(), '.next')).length} lists)`);
}
