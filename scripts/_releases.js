/**
 * Intershop PWA release structure: release tags, the commits of each release, and the release a project is based on.
 *
 * Intershop PWA release tags are merge commits on `master`; their second parent is the `develop` state of the release.
 * The commits of release B after release A are therefore `A..B^2`, as described in the PWA migration how-to.
 */

const { compareVersions } = require('./_utils');
const { git, gitLines, isAncestor, resolveCommit, runGit } = require('./_git');

const RELEASE_TAG = /^\d+\.\d+\.\d+$/;
const CHERRY_PICK_TRAILER = /\(cherry picked from commit ([0-9a-f]{40})\)/g;

/** @returns {string[]} release tags (x.y.z) sorted by version */
function listReleaseTags(cwd) {
  return gitLines(['tag', '--list'], { cwd })
    .filter(tag => RELEASE_TAG.test(tag))
    .sort(compareVersions);
}

/** @returns {string | undefined} the remote pointing to the Intershop PWA GitHub repository */
function detectIntershopRemote(cwd) {
  return gitLines(['remote'], { cwd }).find(remote =>
    /intershop\/intershop-pwa(\.git)?\/?$/i.test(runGit(['remote', 'get-url', remote], { cwd }).stdout)
  );
}

/**
 * Fetch the release tags from the Intershop PWA remote and list them.
 * @param {object} [params]
 * @param {string} [params.remote] - Remote name, detected if not given
 * @param {(message: string) => void} [params.warn]
 * @returns {string[]} sorted release tags
 */
function fetchReleaseTags({ remote, warn = () => {}, cwd } = {}) {
  const name = remote || detectIntershopRemote(cwd);
  if (!name) {
    warn('No Intershop PWA remote found, using the local tags. Add one with:');
    warn('  git remote add intershop https://github.com/intershop/intershop-pwa.git');
  } else if (!runGit(['fetch', '--tags', name], { cwd }).ok) {
    warn(`Could not fetch the release tags from ${name}, using the local tags.`);
  }
  return listReleaseTags(cwd);
}

/**
 * Releases to integrate when migrating from `from` to `to`, oldest first.
 * Only tags in the history of `to` are steps, so patch releases of other release lines are left out.
 * @param {string[]} tags - Sorted release tags
 * @returns {string[]}
 */
function releaseSteps(tags, from, to, cwd) {
  return tags.filter(
    tag => compareVersions(tag, from) > 0 && compareVersions(tag, to) <= 0 && isAncestor(tag, to, cwd)
  );
}

/** @returns {string} the reference to the last commit of a release on `develop` */
function releaseTip(tag, cwd) {
  const parents = git(['rev-list', '--parents', '-n', '1', `${tag}^{commit}`], { cwd }).split(' ');
  return parents.length === 3 ? `${tag}^2` : tag;
}

/**
 * Commits of the release `step` after release `previous`.
 * Merge commits are listed separately: they only bring back changes of earlier release branches.
 * @returns {{ commits: string[], merges: string[], tip: string }}
 */
function releaseCommits(previous, step, cwd) {
  const tip = releaseTip(step, cwd);
  const range = `${previous}..${tip}`;
  return {
    tip,
    // parents before children, whatever the commit dates say
    commits: gitLines(['rev-list', '--reverse', '--topo-order', '--no-merges', range], { cwd }),
    merges: gitLines(['rev-list', '--reverse', '--merges', range], { cwd }),
  };
}

/** @returns {Set<string>} commits referenced by `git cherry-pick -x` trailers in the history of `branch` after `since` */
function cherryPickedCommits(branch, since, cwd) {
  const messages = git(
    ['log', '--format=%B', '--fixed-strings', '--grep=cherry picked from commit', branch, '--not', since],
    { cwd }
  );
  return new Set([...messages.matchAll(CHERRY_PICK_TRAILER)].map(match => match[1]));
}

/**
 * Commits of a release that `branch` already contains, either as the same commit, as a commit with the same
 * changes (`git cherry`), or as a commit created by `git cherry-pick -x`.
 * @param {{ commits: string[], tip: string }} release - Result of releaseCommits
 * @param {Set<string>} [picked] - Result of cherryPickedCommits, computed once per branch
 * @returns {Set<string>}
 */
function appliedCommits(branch, previous, release, picked = new Set(), cwd) {
  if (!release.commits.length) {
    return new Set();
  }
  if (isAncestor(release.tip, branch, cwd)) {
    return new Set(release.commits);
  }
  // `git cherry` marks commits without an equivalent in `branch` with '+' and omits commits in its history
  const missing = new Set(
    gitLines(['cherry', branch, release.tip, previous], { cwd })
      .filter(line => line.startsWith('+'))
      .map(line => line.slice(2))
      .filter(commit => !picked.has(commit))
  );
  return new Set(release.commits.filter(commit => !missing.has(commit)));
}

/**
 * Determine the Intershop PWA release a branch is actually based on.
 *
 * Starts with the newest release tag in the history of the branch. Later releases count as integrated
 * when the branch contains all of their commits, which is the case after a migration by cherry-pick.
 * The first release with only some of its commits present is reported as partially integrated.
 *
 * @param {object} params
 * @param {string} params.branch
 * @param {string[]} params.tags - Sorted release tags
 * @param {string} [params.until] - Do not look beyond this release
 * @param {string} [params.cwd]
 * @returns {{ historyBase: string, baseline: string, integrated: string[],
 *             partial?: { tag: string, applied: number, total: number } } | undefined}
 */
function detectBaseline({ branch, tags, until, cwd }) {
  // projects forked from develop contain the release state (tag^2) but not the release merge on master
  const historyBase = [...tags]
    .reverse()
    .find(tag => isAncestor(tag, branch, cwd) || isAncestor(releaseTip(tag, cwd), branch, cwd));
  if (!historyBase) {
    return undefined;
  }

  const last = until || tags[tags.length - 1];
  const picked = cherryPickedCommits(branch, historyBase, cwd);
  const integrated = [];
  let baseline = historyBase;
  let partial;

  for (const tag of releaseSteps(tags, historyBase, last, cwd)) {
    const release = releaseCommits(baseline, tag, cwd);
    const applied = appliedCommits(branch, baseline, release, picked, cwd);
    if (applied.size < release.commits.length) {
      if (applied.size > 0) {
        partial = { tag, applied: applied.size, total: release.commits.length };
      }
      break;
    }
    integrated.push(tag);
    baseline = tag;
  }

  return { historyBase, baseline, integrated, partial };
}

/** @returns {string} the version in package.json of a reference, or '' */
function packageVersion(ref, cwd) {
  if (!resolveCommit(ref, cwd)) {
    return '';
  }
  try {
    return JSON.parse(git(['show', `${ref}:package.json`], { cwd })).version || '';
  } catch {
    return '';
  }
}

module.exports = {
  RELEASE_TAG,
  listReleaseTags,
  detectIntershopRemote,
  fetchReleaseTags,
  releaseSteps,
  releaseTip,
  releaseCommits,
  cherryPickedCommits,
  appliedCommits,
  detectBaseline,
  packageVersion,
};
