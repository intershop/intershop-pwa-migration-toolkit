#!/usr/bin/env node

/**
 * Checks that custom themes define all variables of the standard theme they were copied from.
 *
 * A new Intershop PWA release can add variables to src/styles/themes/b2b|b2c/variables.scss.
 * Custom theme copies then fail to build with "Undefined variable". Run this after the migration,
 * before the first build, and add the missing variables with sync-custom-theme-variables.js.
 *
 * Usage: node scripts/validate-theme-completeness.js [<theme>...] [--reference b2b|b2c] [--project-dir <path>]
 */

const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');
const { projectDir } = require('./_project-dir');
const { log, chalk } = require('./_utils');
const { STANDARD_THEMES, customThemes, compareTheme } = require('./_themes');

const argv = yargs(hideBin(process.argv))
  .usage('Usage: $0 [<theme>...] [options]')
  .option('reference', {
    choices: STANDARD_THEMES,
    describe: 'Standard theme to compare with (default: b2c for themes with properties.scss, else b2b)',
  })
  .option('project-dir', { type: 'string', describe: 'Path to the PWA project (default: cwd)' })
  .strictOptions()
  .help()
  .parse();

const themes = argv._.length ? argv._.map(String) : customThemes(projectDir);
if (!themes.length) {
  log.success('No custom themes with a variables.scss found.');
  process.exit(0);
}

let incomplete = 0;
for (const theme of themes) {
  let result;
  try {
    result = compareTheme(projectDir, theme, argv.reference);
  } catch (error) {
    log.error(`${theme}: ${error.message}`);
    incomplete++;
    continue;
  }
  const { reference, missingUses, missingVariables, referenceCount } = result;
  if (!missingUses.length && !missingVariables.length) {
    log.success(`${theme}: all ${referenceCount} variables of ${reference} are defined.`);
    continue;
  }
  incomplete++;
  log.warning(`${theme}: incomplete compared to ${reference}`);
  for (const use of missingUses) {
    console.log(`  ${chalk.yellow(use)}`);
  }
  for (const name of missingVariables) {
    console.log(`  ${chalk.red(name)}`);
  }
}

if (incomplete) {
  console.log();
  log.info('Add the missing definitions with the standard values, then adapt them to the theme:');
  console.log('  node scripts/sync-custom-theme-variables.js [<theme>...]');
}
process.exit(incomplete ? 1 : 0);
