/**
 * Runs the migration schematics of a current Intershop PWA version on a project.
 *
 * Migration schematics for a release can be added with later PWA releases, so the project's own
 * `schematics` folder may lack them. The schematics are therefore built from a separate checkout of
 * the PWA, cached per commit, and executed with that checkout's Angular DevKit on the project.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { compareVersions, log } = require('./_utils');
const { git, resolveCommit, runNpm } = require('./_git');

const DEFAULT_CACHE_ROOT = path.join(__dirname, '..', '.cache', 'pwa-schematics');
const MIGRATIONS_JSON = path.join('schematics', 'dist', 'migrations', 'migrations.json');

/** @returns {string} path of the built migration collection of a PWA checkout */
function migrationsCollection(pwaDir) {
  return path.join(pwaDir, MIGRATIONS_JSON);
}

function isPrepared(pwaDir) {
  return (
    fs.existsSync(migrationsCollection(pwaDir)) &&
    fs.existsSync(path.join(pwaDir, 'node_modules', '@angular-devkit', 'schematics', 'package.json'))
  );
}

/**
 * Provide a PWA checkout with built schematics for a reference of the project repository.
 * @param {object} params
 * @param {string} params.projectDir - Repository that contains the reference, e.g. a fetched release tag
 * @param {string} params.ref - Release tag or other reference of the Intershop PWA
 * @param {string} [params.cacheRoot]
 * @returns {string} the checkout directory
 */
function prepareSchematics({ projectDir, ref, cacheRoot = DEFAULT_CACHE_ROOT }) {
  const commit = resolveCommit(ref, projectDir);
  if (!commit) {
    throw new Error(`'${ref}' is not known in ${projectDir}. Fetch the Intershop PWA tags first.`);
  }
  const pwaDir = path.join(cacheRoot, commit.slice(0, 12));
  if (isPrepared(pwaDir)) {
    log.info(`Using the cached schematics of ${ref} in ${pwaDir}`);
    return pwaDir;
  }

  log.info(`Preparing the migration schematics of ${ref} in ${pwaDir}...`);
  fs.rmSync(pwaDir, { recursive: true, force: true });
  fs.mkdirSync(cacheRoot, { recursive: true });
  // --shared reuses the objects of the project repository instead of downloading the PWA again
  git(['clone', '--quiet', '--shared', '--no-checkout', projectDir, pwaDir]);
  git(['checkout', '--quiet', '--detach', commit], { cwd: pwaDir });

  // lifecycle scripts would set up git hooks and the development environment, which are not needed
  if (!runNpm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: pwaDir }).ok) {
    throw new Error(`npm ci failed in ${pwaDir}`);
  }
  if (!runNpm(['run', 'build:schematics'], { cwd: pwaDir }).ok) {
    throw new Error(`Building the schematics failed in ${pwaDir}`);
  }
  if (!fs.existsSync(migrationsCollection(pwaDir))) {
    throw new Error(`${ref} provides no migration schematics (${MIGRATIONS_JSON} is missing).`);
  }
  return pwaDir;
}

/** @returns {{ name: string, version: string, description: string }[]} migrations of a PWA checkout */
function listMigrations(pwaDir) {
  const { schematics } = JSON.parse(fs.readFileSync(migrationsCollection(pwaDir), 'utf-8'));
  return Object.entries(schematics).map(([name, { version, description }]) => ({ name, version, description }));
}

/**
 * Migrations registered for versions after `from` up to and including `to`, in version order.
 * This matches the selection of `ng update --migrate-only --from --to`.
 */
function migrationsInRange(migrations, from, to) {
  return migrations
    .filter(({ version }) => compareVersions(version, from) > 0 && compareVersions(version, to) <= 0)
    .sort((a, b) => compareVersions(a.version, b.version));
}

/**
 * Execute migrations on a project. Runs in a separate Node.js process with the project as working
 * directory, because Angular's own migrations read the project's TypeScript configuration from there.
 * @returns {boolean} whether all migrations succeeded
 */
function runMigrations({ pwaDir, projectDir, names }) {
  if (!names.length) {
    return true;
  }
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, '_execute-pwa-migrations.js'), pwaDir, ...names],
    { cwd: projectDir, stdio: 'inherit' }
  );
  return result.status === 0;
}

module.exports = {
  DEFAULT_CACHE_ROOT,
  prepareSchematics,
  listMigrations,
  migrationsInRange,
  runMigrations,
};
