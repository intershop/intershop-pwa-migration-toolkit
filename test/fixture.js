/**
 * Throwaway Git repositories that mimic the Intershop PWA release structure.
 *
 * Release tags are merge commits on master whose second parent is the develop state of the release.
 * A customer branch starts at a release and customizes files that later releases change as well.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', 'scripts');

/** Git configuration independent of the user's global and system configuration */
function isolateGit() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-gitconfig-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, 'config');
  fs.writeFileSync(
    config,
    [
      '[user]',
      '  name = Test',
      '  email = test@example.com',
      '[init]',
      '  defaultBranch = develop',
      '[core]',
      '  autocrlf = false',
      '[commit]',
      '  gpgsign = false',
      '',
    ].join('\n')
  );
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  delete process.env.PWA_PROJECT_DIR;
}

function run(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed:\n${result.stderr}${result.stdout}`);
  }
  return result.stdout.trim();
}

function write(dir, file, content) {
  const target = path.join(dir, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof content === 'string' ? content : `${JSON.stringify(content, undefined, 2)}\n`);
}

function commit(dir, files, message) {
  for (const [file, content] of Object.entries(files)) {
    write(dir, file, content);
    run(dir, ['add', file]);
  }
  run(dir, ['commit', '--quiet', '-m', message]);
  return run(dir, ['rev-parse', 'HEAD']);
}

function release(dir, version) {
  commit(dir, { 'package.json': { name: 'intershop-pwa', version } }, `chore: release ${version}`);
  run(dir, ['switch', '--quiet', 'master']);
  run(dir, ['merge', '--quiet', '--no-ff', '--no-edit', '-m', `Release ${version}`, 'develop']);
  run(dir, ['tag', version]);
  run(dir, ['switch', '--quiet', 'develop']);
}

const lines = (...content) => `${content.join('\n')}\n`;

/**
 * Creates the fixture repository:
 *
 * - 1.0.0: initial PWA
 * - 1.1.0: changes the component (conflicts with the customer), adds a translation key next to the
 *          customer's key, updates package-lock.json, and contains a merged feature branch
 * - 1.2.0: adds a file
 * - customer: branch from 1.0.0 with customizations of the same files
 *
 * @returns {{ dir: string, commits: Record<string, string> }}
 */
function createFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-fixture-'));
  run(dir, ['init', '--quiet']);
  const commits = {};

  commit(
    dir,
    {
      'package.json': { name: 'intershop-pwa', version: '0.0.0' },
      'package-lock.json': { lockfileVersion: 3, packages: { a: '1.0.0' } },
      'src/app/component.html': lines('<div>', '  <span>title</span>', '</div>'),
      'src/assets/i18n/en_US.json': { 'a.key': 'A', 'c.key': 'C' },
      'src/environments/environment.model.ts': "features: ['compare'],\n",
    },
    'feat: initial PWA'
  );
  run(dir, ['branch', 'master']);
  release(dir, '1.0.0');

  commits.component = commit(
    dir,
    { 'src/app/component.html': lines('<div class="new">', '  <span>title</span>', '</div>') },
    'feat: restyle the component'
  );
  commits.translation = commit(
    dir,
    { 'src/assets/i18n/en_US.json': { 'a.key': 'A', 'b.key': 'B', 'c.key': 'C' } },
    'feat: add b.key'
  );
  commits.lock = commit(dir, { 'package-lock.json': { lockfileVersion: 3, packages: { a: '1.1.0' } } }, 'deps: update a');
  run(dir, ['switch', '--quiet', '--create', 'feature']);
  commits.feature = commit(dir, { 'src/app/feature.ts': 'export const feature = 1;\n' }, 'feat: add feature');
  run(dir, ['switch', '--quiet', 'develop']);
  run(dir, ['merge', '--quiet', '--no-ff', '--no-edit', 'feature']);
  release(dir, '1.1.0');

  commits.added = commit(dir, { 'src/app/added.ts': 'export const added = 1;\n' }, 'feat: add a file');
  release(dir, '1.2.0');

  run(dir, ['switch', '--quiet', '--create', 'customer', '1.0.0']);
  commit(
    dir,
    {
      'src/app/component.html': lines('<div class="custom">', '  <span>title</span>', '</div>'),
      'src/assets/i18n/en_US.json': { 'a.key': 'A', 'a.zcustom': 'Custom', 'c.key': 'C' },
      'package-lock.json': { lockfileVersion: 3, packages: { a: '1.0.0', custom: '1.0.0' } },
      'src/environments/environment.model.ts': "features: ['compare', 'customFeature'],\n",
      'src/app/custom.ts': 'export const custom = 1;\n',
    },
    'feat: customize the PWA'
  );

  return { dir, commits };
}

function removeFixture(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Runs a toolkit script with the fixture as project directory */
function runScript(script, args, cwd) {
  const result = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], {
    cwd,
    encoding: 'utf-8',
    env: { ...process.env, FORCE_COLOR: '0' },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

module.exports = { isolateGit, createFixture, removeFixture, run, write, commit, runScript };
