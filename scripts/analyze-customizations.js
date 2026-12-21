#!/usr/bin/env node

/**
 * Analyze Customizations: Overview of custom vs. standard files
 *
 * Provides an overview of the customization landscape BEFORE migration:
 *   - Custom files (project-specific, not in standard PWA)
 *   - Customized standard files (standard files modified by the project)
 *   - Unchanged standard files (untouched, will auto-update)
 *   - Updated upstream files (changed in the new PWA version)
 *   - Conflict-prone files (both customized AND updated upstream)
 *
 * The project changes are compared against the release the project is based on (baseline),
 * detected like in migrate-custom-branch.js, also for releases integrated by cherry-picking.
 *
 * Usage: node scripts/analyze-customizations.js --help
 */

const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');
const { projectDir } = require('./_project-dir');
const { log, chalk } = require('./_utils');
const { git, gitLines, resolveCommit } = require('./_git');
const releases = require('./_releases');

const argv = yargs(hideBin(process.argv))
  .usage('Usage: $0 [options]')
  .option('source-branch', { type: 'string', describe: 'Your custom branch (default: current branch)' })
  .option('target-tag', { type: 'string', describe: 'Target Intershop PWA release (default: newest release)' })
  .option('source-base', { type: 'string', describe: 'Release the project is based on (default: detected)' })
  .option('intershop-remote', { type: 'string', describe: 'Intershop PWA remote (default: detected)' })
  .option('themes', { type: 'string', describe: 'Comma-separated theme names for override detection, e.g. b2c,brand' })
  .option('json', { type: 'boolean', default: false, describe: 'Output as JSON' })
  .option('project-dir', { type: 'string', describe: 'Path to the PWA project (default: cwd)' })
  .example('$0 --target-tag 13.0.0', 'Analyze before migrating to 13.0.0')
  .example('$0 --target-tag 13.0.0 --themes b2c,brand', 'Also list theme override files')
  .strict()
  .help()
  .parse();

const cwd = projectDir;
const outputJson = argv.json;
const themes = argv.themes ? argv.themes.split(',').map(t => t.trim()).filter(Boolean) : [];

function fail(message) {
  log.error(message);
  process.exit(1);
}

// ─── Setup ──────────────────────────────────────────────────────────────────

const tags = releases.fetchReleaseTags({
  remote: argv.intershopRemote,
  warn: message => !outputJson && log.warning(message),
  cwd,
});
if (!tags.length) {
  fail('No Intershop PWA release tags found. Fetch them with: git fetch <intershop-remote> --tags');
}

const sourceBranch = argv.sourceBranch || git(['branch', '--show-current'], { cwd });
if (!sourceBranch || !resolveCommit(sourceBranch, cwd)) {
  fail(`Source branch '${sourceBranch}' does not exist. Use --source-branch.`);
}
const targetBranch = argv.targetTag || tags[tags.length - 1];
if (!tags.includes(targetBranch)) {
  fail(`'${targetBranch}' is not an Intershop PWA release tag.`);
}

let baseline = argv.sourceBase;
if (baseline && !tags.includes(baseline)) {
  fail(`'${baseline}' is not an Intershop PWA release tag.`);
}
if (!baseline) {
  const detected = releases.detectBaseline({ branch: sourceBranch, tags, until: targetBranch, cwd });
  if (!detected) {
    fail(`No Intershop PWA release is in the history of ${sourceBranch}. Specify it with --source-base <tag>.`);
  }
  baseline = detected.baseline;
}

// ─── Analysis ───────────────────────────────────────────────────────────────

if (!outputJson) {
  log.header('Customization Analysis');
  log.info(`Source (your project):  ${sourceBranch}`);
  log.info(`Baseline release:       ${baseline}`);
  log.info(`Target release:         ${targetBranch}`);
  if (themes.length > 0) log.info(`Override themes:        ${themes.join(', ')}`);
  console.log();
}

function changedFiles(from, to) {
  return gitLines(['diff', '--name-status', '--no-renames', from, to], { cwd }).map(line => {
    const [status, file] = line.split('\t');
    return { status: status[0], file };
  });
}

// 1. Files changed by the PROJECT (baseline vs source) = customizations
const projectChanges = changedFiles(baseline, sourceBranch);

// 2. Files changed UPSTREAM (baseline vs target) = what the new version brings
const upstreamChanges = changedFiles(baseline, targetBranch);

const projectFileMap = new Map(projectChanges.map(c => [c.file, c.status]));
const upstreamFileMap = new Map(upstreamChanges.map(c => [c.file, c.status]));

const allSourceFiles = gitLines(['ls-tree', '-r', '--name-only', sourceBranch], { cwd });
const targetFileSet = new Set(gitLines(['ls-tree', '-r', '--name-only', targetBranch], { cwd }));
// ─── Categorize ─────────────────────────────────────────────────────────────

// Filter for relevant source files (src/, projects/)
const relevantFilter = f => f.startsWith('src/') || f.startsWith('projects/');
const isOverrideFile = f => themes.length > 0 && themes.some(t => f.includes(`.${t}.`));

const categories = {
  // Custom-only: files added by project, not in standard PWA
  customOnly: [],
  // Override files: <file>.<theme>.<ext> theme overrides
  overrideFiles: [],
  // Customized standard: standard files modified by the project
  customizedStandard: [],
  // Conflict-prone: customized AND updated upstream
  conflictProne: [],
  // Updated upstream only: changed in new version, NOT customized
  updatedUpstream: [],
  // Deleted upstream: removed in new version
  deletedUpstream: [],
  // Unchanged: not touched by either side
  unchanged: 0,
};

// Process project changes
for (const { file, status } of projectChanges) {
  if (!relevantFilter(file)) continue;

  if (status === 'A' && !targetFileSet.has(file)) {
    // File added by project, not part of the standard
    if (isOverrideFile(file)) {
      categories.overrideFiles.push(file);
    } else {
      categories.customOnly.push(file);
    }
  } else {
    // Standard file modified/deleted by project, or added by both
    if (upstreamFileMap.has(file)) {
      categories.conflictProne.push({
        file,
        projectChange: status,
        upstreamChange: upstreamFileMap.get(file),
      });
    } else {
      categories.customizedStandard.push({ file, status });
    }
  }
}

// Process upstream-only changes (not customized)
for (const { file, status } of upstreamChanges) {
  if (!relevantFilter(file)) continue;
  if (projectFileMap.has(file)) continue; // already in customized or conflict-prone

  if (status === 'D') {
    categories.deletedUpstream.push(file);
  } else {
    categories.updatedUpstream.push(file);
  }
}

// Count unchanged (rough estimate)
const touchedFiles = new Set([...projectFileMap.keys(), ...upstreamFileMap.keys()]);
categories.unchanged = allSourceFiles.filter(f => relevantFilter(f) && !touchedFiles.has(f)).length;

// ─── Output ─────────────────────────────────────────────────────────────────

if (outputJson) {
  console.log(JSON.stringify({
    source: sourceBranch,
    target: targetBranch,
    baseline,
    themes,
    categories: {
      customOnly: categories.customOnly,
      overrideFiles: categories.overrideFiles,
      customizedStandard: categories.customizedStandard.map(c => c.file),
      conflictProne: categories.conflictProne,
      updatedUpstream: categories.updatedUpstream.length,
      deletedUpstream: categories.deletedUpstream,
      unchanged: categories.unchanged,
    },
    summary: {
      customOnly: categories.customOnly.length,
      overrideFiles: categories.overrideFiles.length,
      customizedStandard: categories.customizedStandard.length,
      conflictProne: categories.conflictProne.length,
      updatedUpstream: categories.updatedUpstream.length,
      deletedUpstream: categories.deletedUpstream.length,
      unchanged: categories.unchanged,
    },
  }, null, 2));
  process.exit(0);
}

// Human-readable output
console.log();

// ── Conflict-prone files (most important)
if (categories.conflictProne.length > 0) {
  log.section(`CONFLICT-PRONE: Customized AND updated upstream (${categories.conflictProne.length})`);
  log.info('These files WILL likely cause merge conflicts. Plan review time for each.');
  console.log();
  for (const { file, projectChange, upstreamChange } of categories.conflictProne) {
    const pLabel = projectChange === 'M' ? 'modified' : projectChange === 'D' ? 'deleted' : projectChange;
    const uLabel = upstreamChange === 'M' ? 'modified' : upstreamChange === 'D' ? 'deleted' : upstreamChange === 'A' ? 'added' : upstreamChange;
    console.log(`  ${chalk.red(file)}`);
    console.log(`    project: ${pLabel}, upstream: ${uLabel}`);
  }
  console.log();
}

// ── Custom-only files
if (categories.customOnly.length > 0) {
  log.section(`CUSTOM FILES: Project-specific, not in standard PWA (${categories.customOnly.length})`);
  log.info('These are your own files. They won\'t be affected by the migration.');
  console.log();
  categories.customOnly.slice(0, 30).forEach(f => console.log(`  ${chalk.green(f)}`));
  if (categories.customOnly.length > 30) log.info(`  ... and ${categories.customOnly.length - 30} more`);
  console.log();
}

// ── Override files
if (categories.overrideFiles.length > 0) {
  log.section(`OVERRIDE FILES: Theme overrides .${themes.join('/.')} (${categories.overrideFiles.length})`);
  log.info('These extend standard files. Check if the base file changed upstream.');
  console.log();
  categories.overrideFiles.slice(0, 30).forEach(f => console.log(`  ${chalk.cyan(f)}`));
  if (categories.overrideFiles.length > 30) log.info(`  ... and ${categories.overrideFiles.length - 30} more`);
  console.log();
}

// ── Customized standard files (no upstream change)
if (categories.customizedStandard.length > 0) {
  log.section(`CUSTOMIZED STANDARD: Modified standard files, no upstream change (${categories.customizedStandard.length})`);
  log.info('These were modified by your project but NOT changed in the new version. Safe.');
  console.log();
  categories.customizedStandard.slice(0, 30).forEach(({ file, status }) => {
    const label = status === 'D' ? chalk.red('deleted') : chalk.yellow('modified');
    console.log(`  ${file} (${label})`);
  });
  if (categories.customizedStandard.length > 30) log.info(`  ... and ${categories.customizedStandard.length - 30} more`);
  console.log();
}

// ── Updated upstream (not customized)
if (categories.updatedUpstream.length > 0) {
  log.section(`UPDATED UPSTREAM: Changed in new version, NOT customized (${categories.updatedUpstream.length})`);
  log.info('These will auto-update cleanly during migration. No action needed.');
  console.log();
}

// ── Deleted upstream
if (categories.deletedUpstream.length > 0) {
  log.section(`DELETED UPSTREAM: Removed in the new version (${categories.deletedUpstream.length})`);
  log.info('These files no longer exist in the new PWA. Check for references.');
  console.log();
  categories.deletedUpstream.slice(0, 20).forEach(f => console.log(`  ${chalk.dim(f)}`));
  if (categories.deletedUpstream.length > 20) log.info(`  ... and ${categories.deletedUpstream.length - 20} more`);
  console.log();
}

// ── Summary
log.header('Summary');
console.log();
const total = categories.customOnly.length + categories.overrideFiles.length
  + categories.customizedStandard.length + categories.conflictProne.length
  + categories.updatedUpstream.length + categories.unchanged;

console.log(`  ${chalk.red('⚠ Conflict-prone')}       ${String(categories.conflictProne.length).padStart(5)}  ← review required`);
console.log(`  ${chalk.green('✚ Custom files')}          ${String(categories.customOnly.length).padStart(5)}  ← your own, safe`);
if (themes.length > 0) {
  console.log(`  ${chalk.cyan('◈ Override files')}         ${String(categories.overrideFiles.length).padStart(5)}  ← check base changes`);
}
console.log(`  ${chalk.yellow('✎ Customized standard')}   ${String(categories.customizedStandard.length).padStart(5)}  ← safe (no upstream change)`);
console.log(`  ${chalk.blue('↑ Updated upstream')}      ${String(categories.updatedUpstream.length).padStart(5)}  ← auto-update`);
if (categories.deletedUpstream.length > 0) {
  console.log(`  ${chalk.dim('✗ Deleted upstream')}      ${String(categories.deletedUpstream.length).padStart(5)}  ← check references`);
}
console.log(`  ${chalk.dim('─ Unchanged')}             ${String(categories.unchanged).padStart(5)}  ← no action`);
console.log();

if (categories.conflictProne.length > 0) {
  const effort = categories.conflictProne.length <= 5 ? 'Low' :
    categories.conflictProne.length <= 20 ? 'Medium' :
    categories.conflictProne.length <= 50 ? 'High' : 'Very High';
  log.info(`Estimated migration effort: ${effort} (${categories.conflictProne.length} conflict-prone file(s))`);
}

console.log();
log.info('Tip: Use --json flag to pipe output to other tools or AI assistants.');
