// SonarCloud's rules, run locally (`npm run lint:sonar`, part of `npm run lint`), so a finding shows before the pull
// request instead of after it. Only the sonarjs rules and the few core and unicorn rules Sonar has flagged on YODC
// pull requests run: tsc, knip and the check:* scripts cover the rest.
//
// Findings that existed when their rule came in (4 Dec 2026; 16 Dec for unicorn's two) are recorded in
// eslint-suppressions.json (ESLint bulk suppressions). Lint fails on any new finding and on a suppression that no
// longer matches, so the file only shrinks. Prune it with `npx eslint . --prune-suppressions`; never run
// --suppress-all again to silence new findings.
//
// The parser is Babel's: typescript-eslint needs TypeScript's JS API (at most 6.0), and this repo builds with
// TypeScript 7, which has none. Babel reads the syntax only, so the sonarjs rules that need type information
// switch themselves off, and the two that track names through type positions are off below.
//
// eslint-plugin-sonarjs brings its own TypeScript 6 for that, but npm hoists its ts-api-utils to the root, where
// `require('typescript')` finds the root's TypeScript 7 and crashes on load. So the plugin's own copy is handed to
// ts-api-utils (and only to it) before the plugin loads.
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import babelParser from '@babel/eslint-parser';
import unicorn from 'eslint-plugin-unicorn';
import { defineConfig, globalIgnores } from 'eslint/config';

const sonarDir = path.dirname(createRequire(import.meta.url).resolve('eslint-plugin-sonarjs/package.json'));
const sonarTypescript = createRequire(path.join(sonarDir, 'package.json')).resolve('typescript');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (request === 'typescript' && /[\\/]node_modules[\\/]ts-api-utils[\\/]/.test(parent?.filename ?? '')) return sonarTypescript;
  return resolve.call(this, request, parent, ...rest);
};
const { default: sonarjs } = await import('eslint-plugin-sonarjs');

export default defineConfig(
  // What is gitignored or archived, and the other worktrees under the main checkout.
  globalIgnores([
    '**/node_modules/',
    'dist/',
    'archive/',
    'test-results/',
    'playwright-report/',
    'blob-report/',
    'retro/',
    '.prompts/',
    '.wrangler/',
    '.claude/worktrees/',
  ]),
  {
    files: ['**/*.{ts,mts,js,mjs}'],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: { babelrc: false, configFile: false },
      },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },
  {
    files: ['**/*.{ts,mts}'],
    languageOptions: {
      parserOptions: {
        requireConfigFile: false,
        babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins: ['typescript'] } },
      },
    },
  },
  {
    files: ['**/*.d.{ts,mts}'],
    languageOptions: {
      parserOptions: {
        requireConfigFile: false,
        babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins: [['typescript', { dts: true }]] } },
      },
    },
  },
  sonarjs.configs.recommended,
  {
    rules: {
      // Babel's scope analysis doesn't see a name used only as a type, so these report every type-only import
      // and variable; tsc (noUnusedLocals) and knip already report the real ones.
      'sonarjs/unused-import': 'off',
      'sonarjs/no-unused-vars': 'off',
      // Flagged by Sonar on YODC pull requests (Nov-Dec 2026) and not in sonarjs's recommended set.
      'no-unneeded-ternary': ['error', { defaultAssignment: false }],
      'consistent-this': ['error', 'self'],
    },
  },
  {
    // The two rules Sonar takes from eslint-plugin-unicorn that kept coming back on pull requests (S7755, S7778).
    // Only the two report builders that push a line at a time (`flightRecorder.ts`, `soak-report.ts`) are in
    // eslint-suppressions.json for them; everything else was fixed when the rules came in (16 Dec 2026).
    plugins: { unicorn },
    rules: {
      'unicorn/prefer-at': 'error',
      // `push` on the modal stack opens one modal; it is no array and takes no second one.
      'unicorn/prefer-single-call': ['error', { ignore: ['stack.push', 'modalStack.push'] }],
    },
  },
  {
    // Sprite drawing reads as one stroke or feature a line, in the order it is painted.
    files: ['src/content/cotw/sprites/sculpt/**'],
    rules: { 'unicorn/prefer-single-call': 'off' },
  },
  {
    // Tests spawn git and node by name to try the tooling, and SonarCloud doesn't analyse test files for this rule
    // (S4036). Elsewhere it stays on: an unreviewed S4036 hotspot fails the pull request's quality gate (#161).
    files: ['**/__tests__/**', 'tests/**'],
    rules: { 'sonarjs/no-os-command-from-path': 'off' },
  },
);
