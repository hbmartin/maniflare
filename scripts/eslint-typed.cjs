const path = require('node:path')

module.exports = {
  parser: '@typescript-eslint/parser',
  parserOptions: {
    tsconfigRootDir: path.resolve(__dirname, '..'),
    project: [
      'worker/tsconfig.json',
      'backend/api/tsconfig.json',
      'backend/scheduler/tsconfig.json',
      'backend/shared/tsconfig.json',
    ],
  },
  plugins: ['@typescript-eslint'],
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
  },
}
