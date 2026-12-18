#!/usr/bin/env node

/**
 * Runs the Intershop PWA migration schematics registered for a version range on the project.
 *
 * The schematics are taken from a current PWA version instead of the project, so migrations that
 * later PWA releases added for older releases are included. migrate-custom-branch.js runs them per
 * release automatically; use this script for migrations done without it.
 *
 * Usage: node scripts/run-pwa-migrations.js --from <version> --to <version> [--schematics-ref <ref>]
 */

const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');
const { projectDir } = require('./_project-dir');
const { log } = require('./_utils');
const { listReleaseTags } = require('./_releases');
const pwaMigrations = require('./_pwa-migrations');

const argv = yargs(hideBin(process.argv))
  .usage('Usage: $0 --from <version> --to <version> [options]')
  .options({
    from: { type: 'string', demandOption: true, describe: 'PWA version migrated from (exclusive)' },
    to: { type: 'string', demandOption: true, describe: 'PWA version migrated to (inclusive)' },
    'schematics-ref': { type: 'string', describe: 'PWA reference providing the schematics (default: newest release tag)' },
    list: { type: 'boolean', default: false, describe: 'Only list the migrations' },
    'project-dir': { type: 'string', describe: 'Project directory (default: PWA_PROJECT_DIR or current directory)' },
  })
  .example('$0 --from 11.0.0 --to 12.0.0', 'Run the migrations of PWA 12.0.0')
  .strict()
  .help()
  .parseSync();

const ref = argv.schematicsRef || listReleaseTags(projectDir).pop();
if (!ref) {
  log.error('No Intershop PWA release tags found. Fetch them with: git fetch <intershop-remote> --tags');
  process.exit(1);
}

const pwaDir = pwaMigrations.prepareSchematics({ projectDir, ref });
const migrations = pwaMigrations.migrationsInRange(pwaMigrations.listMigrations(pwaDir), argv.from, argv.to);
if (!migrations.length) {
  log.info(`${ref} provides no migration schematics for versions after ${argv.from} up to ${argv.to}.`);
  process.exit(0);
}
migrations.forEach(({ name, version, description }) => console.log(`  ${version} ${name}: ${description}`));
if (!argv.list) {
  process.exit(pwaMigrations.runMigrations({ pwaDir, projectDir, names: migrations.map(({ name }) => name) }) ? 0 : 1);
}
