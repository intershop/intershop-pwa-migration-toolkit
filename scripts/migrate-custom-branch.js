#!/usr/bin/env node

/**
 * Migrates a customized Intershop PWA project to a newer PWA release.
 *
 * Follows the range cherry-pick approach of the Intershop PWA migration how-to
 * (https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations-how-to.md):
 *   1. Determine the PWA release the project is actually based on.
 *   2. Create a migration branch from the project branch.
 *   3. For each release up to the target: cherry-pick its commits, run its migration schematics.
 *   4. Install the dependencies and list deviations that need a review.
 *
 * Conflicts stop the migration. Resolve them, mark them as resolved with git add, and run the script with --continue.
 * Conflicts in package-lock.json and in translation files without overlapping keys are resolved automatically.
 */

const fs = require('fs');
const path = require('path');
const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');
const { projectDir } = require('./_project-dir');
const { log, chalk, compareVersions } = require('./_utils');
const {
  git,
  gitLines,
  gitPath,
  gitSucceeds,
  gitVersion,
  isCherryPickInProgress,
  resolveCommit,
  runGit,
  runNpm,
  unmergedFiles,
} = require('./_git');
const releases = require('./_releases');
const pwaMigrations = require('./_pwa-migrations');
const { TRANSLATION_FILE, mergeConflictedTranslationFile } = require('./_translations');
const themes = require('./_themes');

const HOW_TO = 'https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations-how-to.md';
const MIGRATION_NOTES = 'https://github.com/intershop/intershop-pwa/blob/develop/docs/guides/migrations.md';
const STATE_FILE = 'pwa-migration-toolkit-state.json';
// conflicts are resolved without an editor; Git for Windows runs the editor command in its own shell
const NO_EDITOR = { GIT_EDITOR: 'true' };
const CONFLICT_EXIT_CODE = 2;

const VIDEO_TUTORIALS = [
  { from: 7, to: 8, title: 'Migrating from PWA 7.0 to 8.0', url: 'https://public.academy.intershop.com/plus/catalog/courses/452' },
  { from: 8, to: 9, title: 'Migrating from PWA 8.0 to 9.0', url: 'https://public.academy.intershop.com/plus/catalog/courses/454' },
  { from: 9, to: 11, title: 'Migrating from PWA 9.0 to 11.0', url: 'https://public.academy.intershop.com/plus/catalog/courses/488' },
];

const argv = yargs(hideBin(process.argv))
  .usage('Usage: $0 [options]\n\nMigrates the project branch to a newer Intershop PWA release by cherry-picking the release commits.')
  .options({
    'source-branch': { type: 'string', describe: 'Project branch to migrate (default: current branch)' },
    'target-tag': { type: 'string', describe: 'Intershop PWA release to migrate to (default: newest release tag)' },
    'migration-branch': { type: 'string', describe: 'Branch to create for the migration (default: migration/<target-tag>)' },
    'source-base': { type: 'string', describe: 'Release the project is based on, if the detection is wrong' },
    'intershop-remote': { type: 'string', describe: 'Git remote of the Intershop PWA (default: auto-detect)' },
    'schematics-ref': { type: 'string', describe: 'PWA reference providing the migration schematics (default: newest release tag)' },
    'skip-migrations': { type: 'boolean', default: false, describe: 'Do not run the migration schematics' },
    'skip-install': { type: 'boolean', default: false, describe: 'Do not run npm install' },
    'dry-run': { type: 'boolean', default: false, describe: 'Only show the migration plan' },
    continue: { type: 'boolean', default: false, describe: 'Continue the migration after resolving conflicts' },
    'project-dir': { type: 'string', describe: 'Project directory (default: PWA_PROJECT_DIR or current directory)' },
  })
  .example('$0 --target-tag 13.1.0', 'Migrate the current branch to PWA 13.1.0')
  .example('$0 --dry-run', 'Show the detected baseline and the releases to integrate')
  .example('$0 --continue', 'Continue after resolving cherry-pick conflicts')
  .strict()
  .help()
  .parseSync();

// ─── State ──────────────────────────────────────────────────────────────────

function statePath() {
  return gitPath(STATE_FILE);
}

function loadState() {
  return fs.existsSync(statePath()) ? JSON.parse(fs.readFileSync(statePath(), 'utf-8')) : undefined;
}

function saveState(state) {
  fs.writeFileSync(statePath(), JSON.stringify(state, undefined, 2));
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function fail(message, ...hints) {
  log.error(message);
  hints.forEach(hint => log.info(hint));
  process.exit(1);
}

function head() {
  return git(['rev-parse', 'HEAD']);
}

function hasChanges() {
  return git(['status', '--porcelain']) !== '';
}

function describeCommits(commits) {
  return commits.length ? gitLines(['log', '--no-walk=unsorted', '--format=%h %s', ...commits]) : [];
}

function printList(items, max = 30) {
  items.slice(0, max).forEach(item => console.log(`  ${item}`));
  if (items.length > max) {
    console.log(`  ... and ${items.length - max} more`);
  }
}

function showVideoTutorials(from, to) {
  const fromMajor = parseInt(from, 10);
  const toMajor = parseInt(to, 10);
  const tutorials = VIDEO_TUTORIALS.filter(t => t.from >= fromMajor && t.to <= toMajor);
  if (tutorials.length) {
    log.info('Video tutorials for this migration:');
    tutorials.forEach(t => console.log(`  ${t.title}: ${chalk.cyan(t.url)}`));
  }
}

function extractFeatures(content) {
  const match = content.match(/features\s*:\s*\[([\s\S]*?)\]/);
  return match ? [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1]) : [];
}

function fileAt(ref, file) {
  const result = runGit(['show', `${ref}:${file}`]);
  return result.ok ? result.stdout : undefined;
}

// ─── Migration Steps ────────────────────────────────────────────────────────

function printPlan({ sourceBranch, baseline, steps }) {
  log.section(`Releases to integrate into ${sourceBranch}`);
  const picked = releases.cherryPickedCommits(sourceBranch, baseline);
  let previous = baseline;
  for (const step of steps) {
    const release = releases.releaseCommits(previous, step);
    const applied = releases.appliedCommits(sourceBranch, previous, release, picked);
    const details = [`${release.commits.length} commits`];
    if (applied.size) details.push(`${applied.size} already present`);
    if (release.merges.length) details.push(`${release.merges.length} merge commits skipped`);
    console.log(`  ${previous} → ${step}: ${details.join(', ')}`);
    previous = step;
  }
}

function printConflictHelp(conflicts, step) {
  const commit = runGit(['log', '-1', '--format=%h %s', 'CHERRY_PICK_HEAD']).stdout;
  console.log();
  log.warning(`Conflict while cherry-picking Intershop PWA ${step} commit ${commit}`);
  printList(conflicts, 100);
  console.log();
  console.log(chalk.yellow('During a cherry-pick, "ours" is the migration branch with your customizations,'));
  console.log(chalk.yellow('"theirs" is the Intershop PWA commit. Keep both the Intershop change and your customization.'));
  console.log();
  log.info('After resolving the files, mark them as resolved and continue the migration:');
  console.log('  git add <files>');
  console.log(`  node "${__filename}" --continue`);
  log.info('If the commit is not needed in your project, skip it instead of resolving the files:');
  console.log('  git cherry-pick --skip');
  console.log(`  node "${__filename}" --continue`);
  if (conflicts.some(file => TRANSLATION_FILE.test(file))) {
    log.info('Keys changed on both sides block the translation files; list them with:');
    console.log(`  node "${path.join(__dirname, 'merge-i18n-files.js')}"`);
  }
  log.info(`See "Resolving Conflicts" in ${HOW_TO}`);
}

/** Resolves lock file and translation conflicts; @returns {string[]} the remaining conflicts */
function resolveConflictsAutomatically() {
  const remaining = [];
  for (const file of unmergedFiles()) {
    if (path.basename(file) === 'package-lock.json') {
      // the how-to resolves the lock file to the Intershop version and regenerates it with npm install
      git(['checkout', '--theirs', '--', file]);
      git(['add', '--', file]);
      log.info(`Resolved ${file} to the Intershop PWA version; npm install regenerates it later.`);
    } else if (
      TRANSLATION_FILE.test(file) &&
      mergeConflictedTranslationFile(file, { onlyWithoutConflicts: true })?.written
    ) {
      git(['add', '--', file]);
      log.info(`Merged the translation keys of ${file}.`);
    } else {
      remaining.push(file);
    }
  }
  return remaining;
}

/**
 * Continues the cherry-pick sequence until it is complete.
 * Exits with CONFLICT_EXIT_CODE on conflicts that need a manual resolution.
 */
function completeCherryPick(state, step, result) {
  const stop = failure => {
    saveState(state);
    fail(`git cherry-pick failed:\n${failure.stderr || failure.stdout}`, `Fix the problem, then run: node "${__filename}" --continue`);
  };
  if (result && !result.ok && !isCherryPickInProgress()) {
    stop(result);
  }
  while (isCherryPickInProgress()) {
    const conflicts = resolveConflictsAutomatically();
    if (conflicts.length) {
      saveState(state);
      printConflictHelp(conflicts, step);
      process.exit(CONFLICT_EXIT_CODE);
    }
    // a commit whose resolution leaves no change cannot be committed and is skipped
    const nothingStaged = gitSucceeds(['diff', '--cached', '--quiet']);
    const next = runGit(['cherry-pick', nothingStaged ? '--skip' : '--continue'], { env: NO_EDITOR });
    if (!next.ok && !unmergedFiles().length) {
      stop(next);
    }
  }
}

/**
 * Cherry-pick the commits of a release that are not in the migration branch yet.
 * Exits with CONFLICT_EXIT_CODE on conflicts that need a manual resolution.
 */
function pickRelease(state, previous, step, resumed) {
  const release = releases.releaseCommits(previous, step);
  const picked = releases.cherryPickedCommits('HEAD', previous);
  const applied = releases.appliedCommits('HEAD', previous, release, picked);
  const missing = release.commits.filter(commit => !applied.has(commit));

  if (resumed) {
    if (missing.length && head() !== state.stepStart) {
      log.warning(`${missing.length} commit(s) of ${step} are not in the migration branch.`);
      log.info('They were skipped, or dropped because the project already contained their changes:');
      printList(describeCommits(missing));
      return;
    }
    if (missing.length) {
      log.info(`The cherry-pick of ${step} was aborted, starting it again.`);
    }
  } else {
    if (release.merges.length) {
      log.info(`Skipping ${release.merges.length} merge commit(s) that re-integrate earlier release branches.`);
    }
    if (applied.size) {
      log.info(`${applied.size} of ${release.commits.length} commits are already in the project.`);
    }
  }
  if (!missing.length) {
    log.success(`All commits of ${step} are integrated.`);
    return;
  }

  log.info(`Cherry-picking ${missing.length} commits of ${step}...`);
  const result = runGit(['cherry-pick', '-x', '--empty=drop', '--stdin'], {
    input: `${missing.join('\n')}\n`,
    env: NO_EDITOR,
  });
  completeCherryPick(state, step, result);
  log.success(`Integrated the commits of ${step}.`);
}

function install(state, label) {
  if (state.skipInstall) {
    return;
  }
  log.info('Installing dependencies (npm install)...');
  if (!runNpm(['install', '--no-audit', '--no-fund']).ok) {
    state.warnings.push(`npm install failed after integrating ${label}.`);
    log.warning('npm install failed. Check the output above.');
    return;
  }
  if (!gitSucceeds(['diff', '--quiet', '--', 'package-lock.json'])) {
    git(['add', '--', 'package-lock.json']);
    git(['commit', '--no-verify', '-m', `chore: update package-lock.json for Intershop PWA ${label}`]);
  }
}

function prepareSchematics(state) {
  if (!state.schematicsDir) {
    state.schematicsDir = pwaMigrations.prepareSchematics({ projectDir, ref: state.schematicsRef });
    saveState(state);
  }
  return state.schematicsDir;
}

function runReleaseMigrations(state, previous, step) {
  if (state.skipMigrations) {
    return;
  }
  const pwaDir = prepareSchematics(state);
  const migrations = pwaMigrations.migrationsInRange(pwaMigrations.listMigrations(pwaDir), previous, step);
  if (!migrations.length) {
    log.info(`No migration schematics for ${step}.`);
    return;
  }

  // migration schematics format their changes with the project's linter
  install(state, step);
  log.info(`Running the migration schematics of ${step}:`);
  migrations.forEach(({ name, description }) => console.log(`  ${name}: ${description}`));
  if (!pwaMigrations.runMigrations({ pwaDir, projectDir, names: migrations.map(({ name }) => name) })) {
    state.warnings.push(`Migration schematics of ${step} reported errors, check their changes.`);
    log.warning('Some migration schematics reported errors. Their changes are committed for review.');
  }
  if (hasChanges()) {
    git(['add', '--all']);
    git([
      'commit',
      '--no-verify',
      '-m',
      `chore: run Intershop PWA ${step} migration schematics`,
      '-m',
      migrations.map(({ name }) => `- ${name}`).join('\n'),
    ]);
    log.success(`Committed the changes of the ${step} migration schematics.`);
  }
}

// ─── Verification ───────────────────────────────────────────────────────────

function checkDeviations({ sourceBranch, baseline, target }) {
  const ignored = file => path.basename(file) === 'package-lock.json';
  const before = new Set(gitLines(['diff', '--name-only', baseline, sourceBranch]).filter(f => !ignored(f)));
  const after = new Set(gitLines(['diff', '--name-only', target, 'HEAD']).filter(f => !ignored(f)));
  const onlyAfter = [...after].filter(file => !before.has(file));
  const onlyBefore = [...before].filter(file => !after.has(file));

  log.section('Deviations from the Intershop PWA');
  log.info(`${before.size} files were customized before the migration, ${after.size} files deviate from ${target} now.`);
  if (onlyAfter.length) {
    log.warning(`Files that now deviate from ${target} without a previous customization (unintended changes?):`);
    printList(onlyAfter);
    log.info(`Restore unintended ones with: git checkout ${target} -- <file>`);
  }
  if (onlyBefore.length) {
    log.warning(`Customized files that now match ${target} (customization lost or obsolete?):`);
    printList(onlyBefore);
  }
  if (!onlyAfter.length && !onlyBefore.length) {
    log.success('The migration branch deviates from the release in the same files as the project before.');
  }
}

function checkFeatureToggles({ sourceBranch, baseline }) {
  const files = gitLines(['ls-tree', '-r', '--name-only', sourceBranch, '--', 'src/environments/']);
  const lost = [];
  for (const file of files) {
    const custom = extractFeatures(fileAt(sourceBranch, file) || '');
    const standard = extractFeatures(fileAt(baseline, file) || '');
    const current = fs.existsSync(file) ? extractFeatures(fs.readFileSync(file, 'utf-8')) : [];
    const missing = custom.filter(feature => !standard.includes(feature) && !current.includes(feature));
    if (missing.length) {
      lost.push(`${file}: ${missing.join(', ')}`);
    }
  }
  if (lost.length) {
    log.section('Feature toggles');
    log.warning('Project-specific feature toggles are missing after the migration:');
    printList(lost);
  }
}

function checkThemeOverrides(state) {
  const script = [projectDir, state.schematicsDir]
    .filter(Boolean)
    .map(dir => path.join(dir, 'scripts', 'check-theme-overrides.mjs'))
    .find(file => fs.existsSync(file));
  if (!script) {
    return;
  }
  log.section('Theme overrides');
  const { spawnSync } = require('child_process');
  spawnSync(process.execPath, [script, state.baseline, state.target], { cwd: projectDir, stdio: 'inherit' });
}

function checkThemeVariables() {
  const incomplete = themes
    .customThemes(projectDir)
    .map(theme => ({ theme, ...themes.compareTheme(projectDir, theme) }))
    .filter(({ missingUses, missingVariables }) => missingUses.length || missingVariables.length);
  if (incomplete.length) {
    log.section('Theme variables');
    log.warning('Custom themes miss variables of the standard theme they were copied from:');
    printList(incomplete.map(({ theme, reference, missingVariables, missingUses }) =>
      `${theme} (${reference}): ${[...missingUses, ...missingVariables].join(', ')}`
    ));
    log.info(`Add them with: node "${path.join(__dirname, 'sync-custom-theme-variables.js')}"`);
  }
}

function finish(state) {
  log.step('final', 'Finishing the migration');
  install(state, state.target);
  checkDeviations(state);
  checkFeatureToggles(state);
  checkThemeOverrides(state);
  checkThemeVariables();
  fs.rmSync(statePath(), { force: true });

  console.log();
  log.success(`Migrated ${state.sourceBranch} from ${state.baseline} to ${state.target} in branch ${state.migrationBranch}.`);
  if (state.warnings.length) {
    log.warning('Check these problems:');
    printList(state.warnings, 100);
  }
  console.log();
  log.info('Next steps:');
  console.log(`  1. Review the migration commits: git log --oneline ${state.sourceBranch}..${state.migrationBranch}`);
  console.log(`  2. Apply the manual steps of the migration notes for each release: ${MIGRATION_NOTES}`);
  console.log('  3. Format, lint, compile, build and test the project: npm run check');
  console.log('  4. Repeat the regression tests in the toolkit and compare them with the baseline:');
  console.log('     npm run regression:capture -- --label after, then npm run regression:compare');
}

function runSteps(state, resumed = false) {
  while (state.index < state.steps.length) {
    const step = state.steps[state.index];
    const previous = state.index ? state.steps[state.index - 1] : state.baseline;
    if (state.phase === 'pick') {
      log.step(`${state.index + 1}/${state.steps.length}`, `Integrating Intershop PWA ${step}`);
      if (!resumed) {
        state.stepStart = head();
        saveState(state);
      }
      pickRelease(state, previous, step, resumed);
      state.phase = 'migrate';
      saveState(state);
    }
    runReleaseMigrations(state, previous, step);
    state.index++;
    state.phase = 'pick';
    saveState(state);
    resumed = false;
  }
  finish(state);
}

// ─── Entry Points ───────────────────────────────────────────────────────────

function start() {
  log.info('Fetching the Intershop PWA release tags...');
  const tags = releases.fetchReleaseTags({ remote: argv.intershopRemote, warn: log.warning });
  if (!tags.length) {
    fail('No Intershop PWA release tags found.', 'Fetch them with: git fetch <intershop-remote> --tags');
  }
  const sourceBranch = argv.sourceBranch || git(['branch', '--show-current']);
  if (!sourceBranch || !resolveCommit(sourceBranch)) {
    fail(`Source branch '${sourceBranch}' does not exist.`);
  }
  const target = argv.targetTag || tags[tags.length - 1];
  if (!tags.includes(target)) {
    fail(`'${target}' is not an Intershop PWA release tag.`, `Newest releases: ${tags.slice(-5).join(', ')}`);
  }

  let baseline = argv.sourceBase;
  if (baseline) {
    if (!tags.includes(baseline)) {
      fail(`'${baseline}' is not an Intershop PWA release tag.`);
    }
    log.info(`Baseline (given): ${baseline}`);
  } else {
    const detected = releases.detectBaseline({ branch: sourceBranch, tags, until: target });
    if (!detected) {
      fail(
        `No Intershop PWA release is in the history of ${sourceBranch}.`,
        'Specify the release the project is based on with --source-base <tag>.'
      );
    }
    baseline = detected.baseline;
    log.info(`Newest release in the history of ${sourceBranch}: ${detected.historyBase}`);
    if (detected.integrated.length) {
      log.info(`Releases integrated by cherry-pick afterwards: ${detected.integrated.join(', ')}`);
    }
    log.info(`Baseline (detected): ${chalk.bold(baseline)}`);
    if (detected.partial) {
      const { tag, applied, total } = detected.partial;
      log.warning(`${applied} of ${total} commits of ${tag} are already in the project; the migration skips them.`);
    }
  }
  const declared = releases.packageVersion(sourceBranch);
  if (declared && declared !== baseline) {
    log.warning(`package.json of ${sourceBranch} declares version ${declared}, the baseline is ${baseline}.`);
    log.info('Use --source-base if the baseline is wrong.');
  }

  if (compareVersions(baseline, target) >= 0) {
    log.success(`${sourceBranch} is already based on ${baseline}, nothing to migrate to ${target}.`);
    return;
  }
  const steps = releases.releaseSteps(tags, baseline, target);
  if (!steps.length) {
    fail(`${target} does not succeed ${baseline} in the Intershop PWA history.`);
  }

  const state = {
    sourceBranch,
    migrationBranch: argv.migrationBranch || `migration/${target}`,
    baseline,
    target,
    steps,
    schematicsRef: argv.schematicsRef || tags[tags.length - 1],
    skipMigrations: argv.skipMigrations,
    skipInstall: argv.skipInstall,
    index: 0,
    phase: 'pick',
    warnings: [],
  };

  printPlan(state);
  showVideoTutorials(baseline, target);
  if (argv.dryRun) {
    console.log();
    log.info(`Dry run: branch ${state.migrationBranch} would be created from ${sourceBranch}. Nothing was changed.`);
    return;
  }

  if (hasChanges()) {
    fail('The working tree contains changes. Commit or stash them first.');
  }
  if (resolveCommit(`refs/heads/${state.migrationBranch}`)) {
    fail(`Branch '${state.migrationBranch}' already exists.`, 'Choose another name with --migration-branch.');
  }
  git(['switch', '--quiet', '--create', state.migrationBranch, sourceBranch]);
  log.success(`Created branch ${state.migrationBranch} from ${sourceBranch}.`);
  saveState(state);
  runSteps(state);
}

function resume() {
  const state = loadState();
  if (!state) {
    fail('No migration to continue.');
  }
  if (git(['branch', '--show-current']) !== state.migrationBranch) {
    fail(`Switch to the migration branch first: git switch ${state.migrationBranch}`);
  }
  if (isCherryPickInProgress()) {
    completeCherryPick(state, state.steps[state.index]);
  }
  if (hasChanges()) {
    fail('The working tree contains changes. Commit or stash them first.');
  }
  runSteps(state, true);
}

function main() {
  process.chdir(projectDir);
  if (!gitSucceeds(['rev-parse', '--git-dir'])) {
    fail(`${projectDir} is not a Git repository.`);
  }
  const { major, minor } = gitVersion();
  if (major < 2 || (major === 2 && minor < 45)) {
    fail('Git 2.45 or newer is required (git cherry-pick --empty=drop).');
  }

  if (argv.continue) {
    resume();
  } else if (loadState()) {
    fail(
      `A migration is in progress (${loadState().migrationBranch}).`,
      'Continue it with --continue, or delete the migration branch and ' + statePath() + ' to start over.'
    );
  } else {
    start();
  }
}

main();
