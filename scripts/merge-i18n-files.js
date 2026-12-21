#!/usr/bin/env node

/**
 * Resolves conflicts in translation files (src/assets/i18n/*.json) by merging them key by key.
 *
 * Keys changed on one side only are merged automatically. Keys that both sides changed differently
 * keep the project value and are listed for review. Files without such keys are marked as resolved.
 *
 * Usage: node scripts/merge-i18n-files.js [<file>...] [--project-dir <path>]
 *        (default: all conflicted translation files)
 */

const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');
const { projectDir } = require('./_project-dir');
const { log } = require('./_utils');
const { git, unmergedFiles } = require('./_git');
const { TRANSLATION_FILE, mergeConflictedTranslationFile } = require('./_translations');

const argv = yargs(hideBin(process.argv))
  .usage('Usage: $0 [<file>...] [options]\n\nMerges conflicted translation files key by key (default: all of them).')
  .option('project-dir', { type: 'string', describe: 'Path to the PWA project (default: PWA_PROJECT_DIR or cwd)' })
  .strictOptions()
  .help()
  .parse();

const files = argv._.map(String);
const targets = files.length ? files : unmergedFiles(projectDir).filter(file => TRANSLATION_FILE.test(file));

if (!targets.length) {
  log.info('No conflicted translation files.');
  process.exit(0);
}

let unresolved = 0;
for (const file of targets) {
  const result = mergeConflictedTranslationFile(file, { cwd: projectDir });
  if (!result) {
    log.error(`${file}: a version is no valid JSON, resolve it manually.`);
    unresolved++;
  } else if (!result.conflicts.length) {
    git(['add', '--', file], { cwd: projectDir });
    log.success(`${file}: merged and marked as resolved.`);
  } else {
    unresolved++;
    log.warning(`${file}: ${result.conflicts.length} key(s) changed on both sides keep the project value:`);
    for (const { key, base, ours, theirs } of result.conflicts) {
      console.log(`  ${key}`);
      console.log(`    before:    ${JSON.stringify(base)}`);
      console.log(`    project:   ${JSON.stringify(ours)}`);
      console.log(`    Intershop: ${JSON.stringify(theirs)}`);
    }
    log.info(`Review these keys, then mark the file as resolved: git add ${file}`);
  }
}
process.exit(unresolved ? 1 : 0);
