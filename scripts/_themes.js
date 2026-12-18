/**
 * Custom theme variables compared to the standard theme they were copied from.
 *
 * `node schematics/customization/add <theme>` copies src/styles/themes/b2b; a configurable theme is copied from b2c
 * (see the PWA guide docs/guides/themes.md). Variables that a new PWA release adds to the standard theme are missing
 * in these copies and break the build with "Undefined variable".
 */

const fs = require('fs');
const path = require('path');

const STANDARD_THEMES = ['b2b', 'b2c'];
const VARIABLE = /^\$([a-zA-Z0-9_-]+)/gm;
const USE = /^@use\s+[^;]+;/gm;

function themesDir(projectDir) {
  return path.join(projectDir, 'src', 'styles', 'themes');
}

function variablesFile(projectDir, theme) {
  return path.join(themesDir(projectDir), theme, 'variables.scss');
}

/** @returns {string[]} themes with a variables.scss that are not standard themes */
function customThemes(projectDir) {
  const dir = themesDir(projectDir);
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !STANDARD_THEMES.includes(entry.name))
    .map(entry => entry.name)
    .filter(theme => fs.existsSync(variablesFile(projectDir, theme)));
}

/** @returns {string} the standard theme a custom theme was copied from: b2c for configurable themes, else b2b */
function referenceTheme(projectDir, theme) {
  return fs.existsSync(path.join(themesDir(projectDir), theme, 'properties.scss')) ? 'b2c' : 'b2b';
}

function variableNames(content) {
  return [...new Set([...content.matchAll(VARIABLE)].map(match => `$${match[1]}`))];
}

function useStatements(content) {
  return [...new Set(content.match(USE) || [])];
}

/**
 * @param {string} projectDir
 * @param {string} theme
 * @param {string} [reference] - Standard theme to compare with (default: see referenceTheme)
 * @returns {{ reference: string, file: string, content: string, referenceContent: string,
 *             missingUses: string[], missingVariables: string[], referenceCount: number }}
 */
function compareTheme(projectDir, theme, reference = referenceTheme(projectDir, theme)) {
  const file = variablesFile(projectDir, theme);
  const content = fs.readFileSync(file, 'utf-8');
  const referenceContent = fs.readFileSync(variablesFile(projectDir, reference), 'utf-8');
  const defined = new Set(variableNames(content));
  const referenceVariables = variableNames(referenceContent);
  return {
    reference,
    file,
    content,
    referenceContent,
    missingUses: useStatements(referenceContent).filter(use => !content.includes(use)),
    missingVariables: referenceVariables.filter(name => !defined.has(name)),
    referenceCount: referenceVariables.length,
  };
}

/**
 * Add the missing @use statements and variable definitions of the reference theme.
 * Variables are appended with the reference value; multi-line definitions are copied completely.
 * @returns {string} the new content
 */
function syncTheme({ content, referenceContent, missingUses, missingVariables, reference }) {
  let result = content;
  if (missingUses.length) {
    const uses = [...result.matchAll(USE)];
    const at = uses.length ? uses[uses.length - 1].index + uses[uses.length - 1][0].length + 1 : 0;
    result = `${result.slice(0, at)}${missingUses.join('\n')}\n${result.slice(at)}`;
  }
  const definitions = missingVariables
    .map(name => referenceContent.match(new RegExp(`^\\${name}\\s*:[\\s\\S]*?;[^\\n]*`, 'm'))?.[0])
    .filter(Boolean);
  if (definitions.length) {
    result = `${result.trimEnd()}\n\n// Variables added from the ${reference} theme, adapt them to the theme\n${definitions.join('\n')}\n`;
  }
  return result;
}

module.exports = { STANDARD_THEMES, customThemes, referenceTheme, compareTheme, syncTheme };
