#!/usr/bin/env node

/**
 * Migration Report Generator
 *
 * Generates a migration report documenting versions, changes,
 * build/test/lint status, regression findings, and recommendations.
 *
 * Usage:
 *   node scripts/generate-migration-report.js [--migration-branch <branch>] [--source-branch <branch>]
 */

const fs = require('fs');
const path = require('path');
const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');
const { projectDir } = require('./_project-dir');
const { log, findFiles, chalk } = require('./_utils');
const { git, gitLines, runGit, runNpm, resolveCommit } = require('./_git');
const releases = require('./_releases');

const argv = yargs(hideBin(process.argv))
  .option('migration-branch', { type: 'string', describe: 'Migrated branch (default: current branch)' })
  .option('source-branch', { type: 'string', describe: 'Branch the migration started from, to count the new commits' })
  .option('project-dir', { type: 'string', describe: 'Path to the PWA project (default: cwd)' })
  .strict()
  .help()
  .parse();

process.chdir(projectDir);

const migrationBranch = argv.migrationBranch || git(['branch', '--show-current']) || 'HEAD';
const reportDate = new Date().toISOString().slice(0, 10);
const reportFile = `migration-report-${reportDate}.md`;

console.log(chalk.cyan('╔════════════════════════════════════════════════════════════════╗'));
console.log(chalk.cyan('║') + chalk.blue('      Migration Report Generator') + '                            ' + chalk.cyan('║'));
console.log(chalk.cyan('╚════════════════════════════════════════════════════════════════╝'));
console.log();

// Helpers
function getPackageVersion(name) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf-8'));
    if (name === 'version') return pkg.version || 'N/A';
    return pkg.dependencies?.[name] || pkg.devDependencies?.[name] || 'N/A';
  } catch { return 'N/A'; }
}

console.log(chalk.blue('📊 Collecting migration data...\n'));

const currentCommit = runGit(['rev-parse', '--short', 'HEAD']).stdout || 'unknown';
const angularVersion = getPackageVersion('@angular/core');
const pwaVersion = getPackageVersion('version');
const nodeVersion = process.version;
const npmVersion = runNpm(['--version'], { inherit: false }).stdout || 'N/A';
const toolkitVersion = require('../package.json').version;

function npmRun(args) {
  const result = runNpm(args, { inherit: false });
  return { success: result.ok, output: `${result.stdout}\n${result.stderr}`.trim() };
}

// Build status
console.log(chalk.yellow('Checking build status...'));
let buildStatus = 'Unknown', buildOutput = '';
const buildResult = npmRun(['run', 'build']);
if (buildResult.success) { buildStatus = '✅ Success'; buildOutput = 'Build completed successfully'; }
else { buildStatus = '❌ Failed'; buildOutput = (buildResult.output || '').split('\n').slice(-20).join('\n'); }

// Test status
console.log(chalk.yellow('Checking test status...'));
let testStatus = 'Unknown', testOutput = '';
const testResult = npmRun(['test', '--', '--passWithNoTests']);
if (testResult.success) { testStatus = '✅ Success'; testOutput = 'All tests passed'; }
else { testStatus = '⚠️ Some issues'; testOutput = (testResult.output || '').split('\n').slice(-20).join('\n'); }

// Lint status
console.log(chalk.yellow('Checking lint status...'));
let lintStatus = 'Unknown', lintErrors = 0, lintWarnings = 0;
const lintResult = npmRun(['run', 'lint']);
if (lintResult.success) { lintStatus = '✅ No issues'; }
else {
  lintStatus = '⚠️ Issues found';
  const lintLines = (lintResult.output || '').split('\n');
  lintErrors = lintLines.filter(l => /error/i.test(l)).length;
  lintWarnings = lintLines.filter(l => /warning/i.test(l)).length;
}

// Custom features
const customExtensions = fs.existsSync(path.join(projectDir, 'src/app/extensions'))
  ? fs.readdirSync(path.join(projectDir, 'src/app/extensions'), { withFileTypes: true }).filter(e => e.isDirectory()).length : 0;
const customThemes = fs.existsSync(path.join(projectDir, 'src/styles/themes'))
  ? fs.readdirSync(path.join(projectDir, 'src/styles/themes'), { withFileTypes: true }).filter(e => e.isDirectory()).length : 0;
const customComponents = findFiles(path.join(projectDir, 'src/app'), /\.component\.ts$/).length;

// Extensions list
let extensionsList = '  - None detected';
try {
  const extDir = path.join(projectDir, 'src/app/extensions');
  if (fs.existsSync(extDir)) {
    const exts = fs.readdirSync(extDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => `  - ${e.name}`);
    if (exts.length > 0) extensionsList = exts.join('\n');
  }
} catch {}

// Theme list
let themesList = '  - None detected';
try {
  const thDir = path.join(projectDir, 'src/styles/themes');
  if (fs.existsSync(thDir)) {
    const ths = fs.readdirSync(thDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => `  - ${e.name}`);
    if (ths.length > 0) themesList = ths.join('\n');
  }
} catch {}

// Branch info
const branchCreated = runGit(['log', '--reverse', '--format=%ci', migrationBranch]).stdout.split('\n')[0];
const lastCommit = runGit(['log', '-1', '--format=%ci']).stdout;

// Customizations relative to the Intershop PWA release the branch is based on
const tags = releases.listReleaseTags();
const baseRelease = tags.length ? releases.detectBaseline({ branch: migrationBranch, tags })?.baseline : undefined;
const sourceBranch = argv.sourceBranch && resolveCommit(argv.sourceBranch) ? argv.sourceBranch : '';

let filesChanged = 'N/A', commits = 'N/A', diffStat = '';
if (baseRelease) {
  const statLines = gitLines(['diff', '--stat', baseRelease, migrationBranch]);
  filesChanged = statLines.at(-1)?.match(/^\s*(\d+)/)?.[1] || '0';
  diffStat = statLines.slice(0, 20).join('\n') || 'No differences';
}
if (sourceBranch) {
  commits = String(gitLines(['rev-list', `${sourceBranch}..${migrationBranch}`]).length);
}

const overall = buildStatus.includes('Success') ? '✅ Ready for review' : '⚠️ Needs attention';

// Regression testing (baseline / after comparison)
let regressionStatus = 'Not done';
let regressionSection = 'No regression findings found (`migration-qa/findings.md`).\n\nFor customized projects see `docs/guides/regression-testing-guide.md`.';
const findingsFile = path.join(projectDir, 'migration-qa', 'findings.md');
if (fs.existsSync(findingsFile)) {
  const header = '| ID | Step | Viewport | Type | Description | Classification | Cause | Decision | Status | Reference | Found | Last seen |';
  const rows = fs.readFileSync(findingsFile, 'utf-8').split(/\r?\n/).filter(line => /^\|\s*F-\d+/.test(line));
  const cells = rows.map(line => line.split(/(?<!\\)\|/).map(c => c.trim()));
  const openBugs = cells.filter(c => c[6] === 'unintended' && ['open', 'fixed'].includes(c[9])).length;
  const untriaged = cells.filter(c => c[6] === '?').length;
  regressionStatus = openBugs || untriaged ? `⚠️ ${openBugs} unintended open, ${untriaged} not triaged` : `✅ ${rows.length} finding(s), none unintended open`;
  regressionSection = rows.length
    ? `**Status:** ${regressionStatus}\n\n${header}\n|${header.split('|').slice(1, -1).map(() => '---').join('|')}|\n${rows.join('\n')}`
    : '**Status:** ✅ No differences to the baseline.';
}

// Generate report
console.log(chalk.blue(`📝 Generating report: ${reportFile}\n`));

const reportContent = `# PWA Migration Report

**Date:** ${reportDate}
**Migration Branch:** \`${migrationBranch}\`
**Current Commit:** \`${currentCommit}\`
**Generated by:** Migration Report Generator v2.0

---

## Executive Summary

| Aspect | Status |
|--------|--------|
| **Build** | ${buildStatus} |
| **Tests** | ${testStatus} |
| **Lint** | ${lintStatus} |
| **Regression testing** | ${regressionStatus} |
| **Overall** | ${overall} |

---

## Migration Details

### Versions
- **Angular Version:** ${angularVersion}
- **PWA Version:** ${pwaVersion}
- **Node Version:** ${nodeVersion}
- **npm Version:** ${npmVersion}
- **Migration Toolkit Version:** ${toolkitVersion}

### Timeline
- **Report Generated:** ${reportDate}
- **Branch Created:** ${(branchCreated || 'N/A').split(' ')[0]}
- **Last Commit:** ${(lastCommit || 'N/A').split(' ')[0]}

---

## Customization Summary

- **Custom Extensions:** ${customExtensions}
${extensionsList}

- **Custom Themes:** ${customThemes}
${themesList}

- **Total Components:** ${customComponents}

---

## Build & Verification Results

### Build: ${buildStatus}
\`\`\`
${buildOutput}
\`\`\`

### Tests: ${testStatus}
\`\`\`
${testOutput}
\`\`\`

### Lint: ${lintStatus}
${lintStatus !== '✅ No issues' ? `- **Errors:** ${lintErrors}\n- **Warnings:** ${lintWarnings}` : ''}

---

## Regression Testing

${regressionSection}

---

## Customizations

${baseRelease ? `**Intershop PWA release:** \`${baseRelease}\`
**Files differing from the release:** ${filesChanged}
**Commits added by the migration:** ${commits}${sourceBranch ? ` (since \`${sourceBranch}\`)` : ' (use --source-branch)'}

### Changed Files (first 20)
\`\`\`
${diffStat}
\`\`\`` : 'No Intershop PWA release tag found in the branch history.'}

---

## Next Steps

${buildStatus.includes('Success') ? `1. Review the customizations: \`git diff ${baseRelease || '<release>'} ${migrationBranch} --stat\`
2. Manual testing of custom features
3. Push to remote: \`git push -u origin ${migrationBranch}\`` : `1. Fix build errors (see build output above)
2. Re-run: \`npm run build\`
3. Re-generate report: \`node scripts/generate-migration-report.js\``}
`;

fs.writeFileSync(reportFile, reportContent);
log.success(`Report saved: ${reportFile}`);
console.log();
console.log(chalk.blue(`📄 View report: cat ${reportFile}`));
console.log();
