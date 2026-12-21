const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { write } = require('./fixture');
const { customThemes, compareTheme, syncTheme } = require('../scripts/_themes');

let dir;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-themes-'));
  const themes = 'src/styles/themes';
  write(dir, `${themes}/b2b/variables.scss`, "@use 'sass:map';\n$a: 1;\n$map: (\n  x: 1,\n  y: 2,\n);\n$b: $a; // note\n");
  write(dir, `${themes}/b2c/variables.scss`, "@use 'sass:list';\n$a: var(--a);\n$c: 3;\n");
  write(dir, `${themes}/brand/variables.scss`, '$a: 5;\n');
  write(dir, `${themes}/configurable/variables.scss`, "@use 'sass:list';\n$a: var(--a);\n$c: 3;\n");
  write(dir, `${themes}/configurable/properties.scss`, '');
  write(dir, `${themes}/placeholder/style.scss`, '');
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('finds custom themes with variables', () => {
  assert.deepEqual(customThemes(dir).sort(), ['brand', 'configurable']);
});

test('compares configurable themes with b2c and others with b2b', () => {
  assert.equal(compareTheme(dir, 'configurable').reference, 'b2c');
  assert.deepEqual(compareTheme(dir, 'configurable').missingVariables, []);

  const brand = compareTheme(dir, 'brand');
  assert.equal(brand.reference, 'b2b');
  assert.deepEqual(brand.missingUses, ["@use 'sass:map';"]);
  assert.deepEqual(brand.missingVariables, ['$map', '$b']);
});

test('adds missing imports and complete definitions', () => {
  assert.equal(
    syncTheme(compareTheme(dir, 'brand')),
    "@use 'sass:map';\n$a: 5;\n\n// Variables added from the b2b theme, adapt them to the theme\n$map: (\n  x: 1,\n  y: 2,\n);\n$b: $a; // note\n"
  );
});
