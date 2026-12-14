module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  settings: {
    react: {
      version: 'detect',
    },
    // Where the pages are when ESLint runs from the repo root (lint-staged).
    next: { rootDir: __dirname },
  },
  plugins: ['lodash', 'unused-imports', 'jsx-a11y'],
  extends: [
    'next/core-web-vitals',
    'plugin:@typescript-eslint/recommended',
    'plugin:react-hooks/recommended',
    'plugin:react/recommended',
    'plugin:react/jsx-runtime',
    'plugin:jsx-a11y/recommended',
    'plugin:@next/next/recommended',
    'prettier',
  ],
  rules: {
    'react/display-name': 'off',
    'react/no-unescaped-entities': 'off',
    'react/jsx-no-target-blank': 'off',
    'react/no-unstable-nested-components': ['error', { allowAsProps: true }],
    '@typescript-eslint/no-empty-function': 'off',
    '@typescript-eslint/no-explicit-any': 'off',
    '@typescript-eslint/no-non-null-assertion': 'off',
    '@typescript-eslint/no-unused-vars': [
      'warn',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      },
    ],
    '@typescript-eslint/no-unused-expressions': [
      'error',
      {
        // allowTernary: true
        enforceForJSX: true,
      },
    ],
    '@next/next/no-img-element': 'off',
    'jsx-a11y/anchor-is-valid': 'off',
    // Our Input component renders an <input>, so a label wrapping it labels it.
    'jsx-a11y/label-has-associated-control': ['error', { controlComponents: ['Input'], depth: 3 }],
    'linebreak-style': ['error', process.platform === 'win32' ? 'windows' : 'unix'],
    'lodash/import-scope': [2, 'member'],
    'unused-imports/no-unused-imports': 'warn',
    'react-hooks/exhaustive-deps': 'off',
    'no-constant-condition': 'off',
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- ESLint loads this config as CommonJS
    ...require('../.eslintrc.hook-args.js'),
  },
  overrides: [
    {
      files: ['**/*.{ts,tsx,js,jsx}'],
      excludedFiles: ['.eslintrc.tailwind.js'],
      rules: {
        // ESLint replaces a rule's options, so keep the hook selectors here too.
        'no-restricted-syntax': [
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- ESLint loads this config as CommonJS
          ...require('../.eslintrc.hook-args.js')['no-restricted-syntax'],
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- ESLint loads this config as CommonJS
          ...require('./.eslintrc.tailwind.js'),
        ],
      },
    },
  ],
  env: {
    browser: true,
    node: true,
  },
}
