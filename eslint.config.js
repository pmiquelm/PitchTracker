// Lint rules for the whole repository (development only: nothing here is served or shipped).
// Run with `npm run lint`. The vendored QR code library is never edited, so it is not linted.
import js from '@eslint/js';
import globals from 'globals';
import { readFileSync, readdirSync } from 'node:fs';
import { parse } from 'espree';

// The sheet script's files share one global scope: each may use what the others declare.
const gsDir = new URL('./apps-script/', import.meta.url);
const gsShared = Object.fromEntries(readdirSync(gsDir).filter((f) => f.endsWith('.gs')).flatMap((f) =>
  parse(readFileSync(new URL(f, gsDir), 'utf8'), { ecmaVersion: 2022, sourceType: 'script' }).body.flatMap((st) =>
    (st.type === 'FunctionDeclaration' ? [st.id.name] : st.type === 'VariableDeclaration' ? st.declarations.map((d) => d.id.name) : []))
    .map((n) => [n, 'readonly'])));

// Apps Script services and the functions it calls by name (menus, triggers, the web app).
const appsScript = {
  SpreadsheetApp: 'readonly', PropertiesService: 'readonly', Utilities: 'readonly', Logger: 'readonly',
  LockService: 'readonly', CacheService: 'readonly', ContentService: 'readonly', HtmlService: 'readonly',
  Sheets: 'readonly', Session: 'readonly', UrlFetchApp: 'readonly',
};

export default [
  { ignores: ['node_modules/**', 'js/vendor/**'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': 'error',
      // Control characters in a regex are deliberate here: they are what input checks reject.
      'no-control-regex': 'off',
      // Errors are rethrown with a message a recorder can read; the cause is not needed.
      'preserve-caught-error': 'off',
    },
  },
  {
    files: ['js/**/*.js', 'dashboard/**/*.js', 'practice/**/*.js'],
    languageOptions: { sourceType: 'module', globals: globals.browser },
  },
  {
    // Ported as is from the claude.ai dashboard's model (CLAUDE.md): kept line for line.
    files: ['dashboard/winprob.js'],
    rules: { 'prefer-const': 'off' },
  },
  {
    files: ['sw.js'],
    languageOptions: { sourceType: 'script', globals: globals.serviceworker },
  },
  {
    files: ['tests/**/*.js', 'tools/**/*.mjs', 'eslint.config.js'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node } },
  },
  {
    files: ['tests/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser } },
  },
  {
    // Every .gs file shares one global scope in Apps Script: functions defined in one are used in
    // the others and called by name from menus and the web app, so "unused" means nothing here.
    files: ['apps-script/**/*.gs'],
    languageOptions: { sourceType: 'script', ecmaVersion: 2022, globals: { ...appsScript, ...gsShared } },
    // A file's own declarations are also in gsShared: that is not a redeclaration.
    rules: { 'no-unused-vars': 'off', 'no-redeclare': ['error', { builtinGlobals: false }] },
  },
];
