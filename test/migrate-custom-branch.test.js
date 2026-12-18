const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { isolateGit, createFixture, removeFixture, run, write, runScript } = require('./fixture');

isolateGit();
const releases = require('../scripts/_releases');

const MIGRATE = 'migrate-custom-branch.js';
const OPTIONS = ['--skip-install', '--skip-migrations'];

let template;
let dir;
before(() => {
  ({ dir: template } = createFixture());
  run(template, ['switch', '--quiet', 'customer']);
});
after(() => removeFixture(template));
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-migrate-'));
  fs.cpSync(template, dir, { recursive: true });
});
afterEach(() => removeFixture(dir));

const migrate = (...args) => runScript(MIGRATE, [...OPTIONS, ...args], dir);
const read = file => fs.readFileSync(path.join(dir, file), 'utf-8');
const unmerged = () => run(dir, ['diff', '--name-only', '--diff-filter=U']);

function resolveComponent() {
  write(dir, 'src/app/component.html', '<div class="new custom">\n  <span>title</span>\n</div>\n');
  run(dir, ['add', 'src/app/component.html']);
}

test('shows the plan without changing anything in a dry run', () => {
  const { status, output } = migrate('--target-tag', '1.2.0', '--dry-run');

  assert.equal(status, 0, output);
  assert.match(output, /Baseline \(detected\): 1\.0\.0/);
  assert.match(output, /1\.0\.0 → 1\.1\.0: 5 commits, 1 merge commits skipped/);
  assert.match(output, /1\.1\.0 → 1\.2\.0: 2 commits/);
  assert.equal(run(dir, ['branch', '--list', 'migration/*']), '');
});

test('migrates release by release and stops on conflicts that need a decision', () => {
  let result = migrate('--target-tag', '1.2.0');
  assert.equal(result.status, 2, result.output);
  assert.equal(run(dir, ['branch', '--show-current']), 'migration/1.2.0');
  assert.equal(unmerged(), 'src/app/component.html');
  assert.match(result.output, /--continue/);

  resolveComponent();
  result = migrate('--continue');
  assert.equal(result.status, 0, result.output);

  // translation keys and the lock file were resolved without stopping
  assert.deepEqual(JSON.parse(read('src/assets/i18n/en_US.json')), {
    'a.key': 'A',
    'a.zcustom': 'Custom',
    'b.key': 'B',
    'c.key': 'C',
  });
  assert.deepEqual(JSON.parse(read('package-lock.json')).packages, { a: '1.1.0' });

  assert.equal(read('src/app/feature.ts'), 'export const feature = 1;\n');
  assert.equal(read('src/app/added.ts'), 'export const added = 1;\n');
  assert.equal(read('src/app/custom.ts'), 'export const custom = 1;\n');
  assert.equal(JSON.parse(read('package.json')).version, '1.2.0');
  assert.match(run(dir, ['log', '-1', '--format=%B']), /\(cherry picked from commit [0-9a-f]{40}\)/);
  assert.equal(run(dir, ['status', '--porcelain']), '');

  const tags = releases.listReleaseTags(dir);
  assert.equal(releases.detectBaseline({ branch: 'HEAD', tags, cwd: dir }).baseline, '1.2.0');
  assert.match(result.output, /deviates from the release in the same files as the project before/);
});

test('restarts a release after the cherry-pick was aborted', () => {
  assert.equal(migrate('--target-tag', '1.1.0').status, 2);
  run(dir, ['cherry-pick', '--abort']);

  const result = migrate('--continue');
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /was aborted, starting it again/);
  assert.equal(unmerged(), 'src/app/component.html');
});

test('reports commits that were skipped during the conflict resolution', () => {
  assert.equal(migrate('--target-tag', '1.1.0').status, 2);
  // the next commit conflicts in the translation file, so git stops again and the toolkit resolves it
  spawnSync('git', ['cherry-pick', '--skip'], { cwd: dir, env: { ...process.env, GIT_EDITOR: 'true' } });
  assert.equal(unmerged(), 'src/assets/i18n/en_US.json');

  const result = migrate('--continue');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /1 commit\(s\) of 1\.1\.0 are not in the migration branch/);
  assert.match(result.output, /restyle the component/);
  assert.match(read('src/app/component.html'), /class="custom"/);
});

test('refuses to start while a migration is in progress', () => {
  assert.equal(migrate('--target-tag', '1.1.0').status, 2);

  const result = migrate('--target-tag', '1.1.0');
  assert.equal(result.status, 1);
  assert.match(result.output, /A migration is in progress/);
});
