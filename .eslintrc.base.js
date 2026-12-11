// ESLint for the packages without rules of their own (backend/scheduler,
// worker, client-common, e2e, scripts) and the repo's root-level files:
// backend/shared's, without type information. Each of their .eslintrc.js
// files uses this.
module.exports = {
  root: true,
  plugins: ['lodash', 'unused-imports'],
  extends: ['eslint:recommended'],
  ignorePatterns: ['dist', 'lib', 'node_modules', '*.d.ts'],
  env: { node: true, es2022: true },
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  overrides: [
    {
      files: ['**/*.ts', '**/*.tsx', '**/*.mts'],
      plugins: ['@typescript-eslint'],
      extends: ['plugin:@typescript-eslint/recommended'],
      parser: '@typescript-eslint/parser',
      rules: {
        '@typescript-eslint/no-empty-object-type': 'off',
        '@typescript-eslint/no-explicit-any': 'off',
        '@typescript-eslint/no-unused-vars': [
          'warn',
          {
            argsIgnorePattern: '^_',
            varsIgnorePattern: '^_',
            caughtErrorsIgnorePattern: '^_',
          },
        ],
        'unused-imports/no-unused-imports': 'warn',
        'no-constant-condition': 'off',
        ...require('./.eslintrc.hook-args.js'),
      },
    },
  ],
  rules: {
    'lodash/import-scope': [2, 'member'],
  },
}
