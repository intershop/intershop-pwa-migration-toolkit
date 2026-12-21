#!/usr/bin/env node

/**
 * Adds the variables and Sass module imports that custom themes miss compared to the standard theme
 * they were copied from, using the standard values. Review and adapt the added values afterwards;
 * `git diff` shows the changes.
 *
 * Usage: node scripts/sync-custom-theme-variables.js [<theme>...] [--reference b2b|b2c] [--project-dir <path>]
 */

const fs = require('fs');
const path = require('path');
const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');
const { projectDir } = require('./_project-dir');
const { log } = require('./_utils');
const { STANDARD_THEMES, customThemes, compareTheme, syncTheme } = require('./_themes');

const argv = yargs(hideBin(process.argv))
  .usage('Usage: $0 [<theme>...] [options]')
  .option('reference', {
    choices: STANDARD_THEMES,
    describe: 'Standard theme to copy from (default: b2c for themes with properties.scss, else b2b)',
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

let failed = false;
for (const theme of themes) {
  let result;
  try {
    result = compareTheme(projectDir, theme, argv.reference);
  } catch (error) {
    log.error(`${theme}: ${error.message}`);
    failed = true;
    continue;
  }
  const { file, reference, missingUses, missingVariables } = result;
  if (!missingUses.length && !missingVariables.length) {
    log.success(`${theme}: complete.`);
    continue;
  }
  fs.writeFileSync(file, syncTheme(result));
  log.info(
    `${theme}: added ${missingVariables.length} variable(s) and ${missingUses.length} module import(s) from ${reference} ` +
      `to ${path.relative(projectDir, file)}.`
  );
}

console.log();
log.info('Review the added values with git diff and adapt them to each theme.');
process.exit(failed ? 1 : 0);
