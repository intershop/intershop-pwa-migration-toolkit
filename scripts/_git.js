/**
 * Shell-free helpers for running git and npm.
 *
 * Arguments are passed as arrays, so paths, branch names and messages need no quoting
 * and behave the same on Windows, Linux and macOS.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const MAX_BUFFER = 256 * 1024 * 1024;

/**
 * Run a git command.
 * @param {string[]} args
 * @param {object} [options]
 * @param {string} [options.cwd]
 * @param {string} [options.input] - Data written to stdin
 * @param {boolean} [options.inherit] - Show the output instead of capturing it
 * @param {object} [options.env] - Additional environment variables
 * @returns {{ ok: boolean, status: number, stdout: string, stderr: string }}
 */
function runGit(args, options = {}) {
  const { cwd, input, inherit = false, env } = options;
  const result = spawnSync('git', args, {
    cwd,
    input,
    encoding: 'utf-8',
    maxBuffer: MAX_BUFFER,
    stdio: inherit ? ['pipe', 'inherit', 'inherit'] : 'pipe',
    env: env ? { ...process.env, ...env } : process.env,
  });
  if (result.error) {
    throw result.error;
  }
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  };
}

/**
 * Run a git command and return its trimmed output; throws if git fails.
 * @param {string[]} args
 * @param {object} [options] - See runGit
 * @returns {string}
 */
function git(args, options = {}) {
  const result = runGit(args, options);
  if (!result.ok) {
    throw new Error(`git ${args.join(' ')} failed:\n${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

/**
 * Run a git command and return its output lines; throws if git fails.
 * @returns {string[]}
 */
function gitLines(args, options = {}) {
  return git(args, options)
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
}

/** @returns {boolean} whether git exits with status 0 */
function gitSucceeds(args, options = {}) {
  return runGit(args, options).ok;
}

/** @returns {string} the commit hash of a reference, or '' if it does not resolve to a commit */
function resolveCommit(ref, cwd) {
  const result = runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd });
  return result.ok ? result.stdout : '';
}

/** @returns {boolean} whether `ancestor` is reachable from `descendant` */
function isAncestor(ancestor, descendant, cwd) {
  return gitSucceeds(['merge-base', '--is-ancestor', ancestor, descendant], { cwd });
}

/** @returns {string} absolute path of a file inside the git directory, e.g. CHERRY_PICK_HEAD */
function gitPath(name, cwd) {
  return path.resolve(cwd || process.cwd(), git(['rev-parse', '--git-path', name], { cwd }));
}

/** @returns {boolean} whether a cherry-pick or its sequence is still in progress */
function isCherryPickInProgress(cwd) {
  return fs.existsSync(gitPath('CHERRY_PICK_HEAD', cwd)) || fs.existsSync(gitPath('sequencer', cwd));
}

/** @returns {string[]} files with unresolved conflicts */
function unmergedFiles(cwd) {
  return gitLines(['diff', '--name-only', '--diff-filter=U'], { cwd });
}

/** @returns {boolean} whether index and working tree contain no changes to tracked files */
function isClean(cwd) {
  return runGit(['status', '--porcelain', '--untracked-files=no'], { cwd }).stdout === '';
}

/** @returns {{ major: number, minor: number, patch: number }} installed git version */
function gitVersion() {
  const match = git(['--version']).match(/(\d+)\.(\d+)\.(\d+)/);
  return match ? { major: +match[1], minor: +match[2], patch: +match[3] } : { major: 0, minor: 0, patch: 0 };
}

/**
 * Run npm. On Windows npm is a batch file, which Node.js only starts through a shell.
 * @param {string[]} args - Plain arguments without spaces or shell characters
 * @param {object} [options]
 * @param {string} [options.cwd]
 * @param {boolean} [options.inherit=true] - Show the output instead of capturing it
 * @returns {{ ok: boolean, stdout: string, stderr: string }}
 */
function runNpm(args, options = {}) {
  const { cwd, inherit = true } = options;
  const windows = process.platform === 'win32';
  const result = spawnSync(windows ? ['npm', ...args].join(' ') : 'npm', windows ? [] : args, {
    cwd,
    encoding: 'utf-8',
    maxBuffer: MAX_BUFFER,
    stdio: inherit ? 'inherit' : 'pipe',
    shell: windows,
  });
  if (result.error) {
    throw result.error;
  }
  return { ok: result.status === 0, stdout: (result.stdout || '').trim(), stderr: (result.stderr || '').trim() };
}

module.exports = {
  runGit,
  git,
  gitLines,
  gitSucceeds,
  resolveCommit,
  isAncestor,
  gitPath,
  isCherryPickInProgress,
  unmergedFiles,
  isClean,
  gitVersion,
  runNpm,
};
