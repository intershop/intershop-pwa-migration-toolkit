const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { isolateGit, createFixture, removeFixture, run } = require('./fixture');

isolateGit();
const releases = require('../scripts/_releases');

let fixture;
before(() => {
  fixture = createFixture();
});
after(() => removeFixture(fixture.dir));

const tags = () => releases.listReleaseTags(fixture.dir);

function pick(branch, ...commits) {
  run(fixture.dir, ['switch', '--quiet', '--create', branch, 'customer']);
  run(fixture.dir, ['cherry-pick', '-x', '--strategy-option=theirs', ...commits]);
  run(fixture.dir, ['switch', '--quiet', 'customer']);
}

test('lists release tags in version order', () => {
  assert.deepEqual(tags(), ['1.0.0', '1.1.0', '1.2.0']);
});

test('release commits exclude merges and include merged feature commits', () => {
  const { commits, merges } = releases.releaseCommits('1.0.0', '1.1.0', fixture.dir);
  const { component, translation, lock, feature } = fixture.commits;
  assert.equal(merges.length, 1);
  assert.equal(commits.length, 5);
  assert.deepEqual(commits.slice(0, 2), [component, translation]);
  assert.deepEqual(commits.slice(2, 4).sort(), [lock, feature].sort());
});

test('detects the release a branch is based on', () => {
  assert.deepEqual(releases.detectBaseline({ branch: 'customer', tags: tags(), cwd: fixture.dir }), {
    historyBase: '1.0.0',
    baseline: '1.0.0',
    integrated: [],
    partial: undefined,
  });
  assert.equal(releases.detectBaseline({ branch: 'develop', tags: tags(), cwd: fixture.dir }).baseline, '1.2.0');
});

test('reports a partially cherry-picked release', () => {
  pick('partial', fixture.commits.component);
  const detected = releases.detectBaseline({ branch: 'partial', tags: tags(), cwd: fixture.dir });
  assert.equal(detected.baseline, '1.0.0');
  assert.deepEqual(detected.partial, { tag: '1.1.0', applied: 1, total: 5 });
});

test('detects a release integrated by cherry-picking', () => {
  const { commits } = releases.releaseCommits('1.0.0', '1.1.0', fixture.dir);
  pick('picked', ...commits);
  const detected = releases.detectBaseline({ branch: 'picked', tags: tags(), cwd: fixture.dir });
  assert.equal(detected.historyBase, '1.0.0');
  assert.equal(detected.baseline, '1.1.0');
  assert.deepEqual(detected.integrated, ['1.1.0']);
});

test('limits the release steps to the target', () => {
  assert.deepEqual(releases.releaseSteps(tags(), '1.0.0', '1.1.0', fixture.dir), ['1.1.0']);
  assert.deepEqual(releases.releaseSteps(tags(), '1.0.0', '1.2.0', fixture.dir), ['1.1.0', '1.2.0']);
});
