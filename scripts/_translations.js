/**
 * Key-based three-way merge of translation files (src/assets/i18n/*.json).
 *
 * Git merges the sorted translation files line by line, so independent changes of neighboring keys
 * conflict. Merging by key only leaves keys that both sides changed differently.
 */

const fs = require('fs');
const { runGit, git } = require('./_git');

const TRANSLATION_FILE = /(^|\/)i18n\/[^/]+\.json$/;

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * @param {object} base - Common ancestor
 * @param {object} ours - Project version (the branch being migrated)
 * @param {object} theirs - Intershop PWA version
 * @returns {{ merged: object, conflicts: { key: string, base: *, ours: *, theirs: * }[] }}
 *          conflicting keys keep the project value
 */
function mergeTranslations(base, ours, theirs) {
  const keys = [...new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])].sort();
  const merged = {};
  const conflicts = [];
  for (const key of keys) {
    let value;
    if (same(ours[key], theirs[key]) || same(theirs[key], base[key])) {
      value = ours[key];
    } else if (same(ours[key], base[key])) {
      value = theirs[key];
    } else {
      value = ours[key];
      conflicts.push({ key, base: base[key], ours: ours[key], theirs: theirs[key] });
    }
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return { merged, conflicts };
}

function stage(number, file, cwd) {
  const result = runGit(['show', `:${number}:${file}`], { cwd });
  return result.ok ? JSON.parse(result.stdout) : {};
}

/**
 * Merge a conflicted translation file from its index stages and write the result.
 * Stage 2 is the checked out branch, stage 3 the commit being applied.
 * @param {string} file - Path relative to the repository root
 * @param {object} [options]
 * @param {boolean} [options.onlyWithoutConflicts] - Leave the file untouched if keys conflict
 * @returns {{ written: boolean, conflicts: object[] } | undefined} undefined if a version is not valid JSON
 */
function mergeConflictedTranslationFile(file, { onlyWithoutConflicts = false, cwd } = {}) {
  let result;
  try {
    result = mergeTranslations(stage(1, file, cwd), stage(2, file, cwd), stage(3, file, cwd));
  } catch {
    return undefined;
  }
  if (result.conflicts.length && onlyWithoutConflicts) {
    return { written: false, conflicts: result.conflicts };
  }
  const root = git(['rev-parse', '--show-toplevel'], { cwd });
  fs.writeFileSync(`${root}/${file}`, `${JSON.stringify(result.merged, undefined, 2)}\n`);
  return { written: true, conflicts: result.conflicts };
}

module.exports = { TRANSLATION_FILE, mergeTranslations, mergeConflictedTranslationFile };
