/** @type {import('ts-jest').JestConfigWithTsJest} */
const { pathsToModuleNameMapper } = require('ts-jest')
const { compilerOptions } = require('./tsconfig')
// API and scheduler regressions run here alongside the script regressions.
const paths = Object.assign({}, compilerOptions.paths, {
  'api/*': ['../api/src/*'],
  'scheduler/*': ['../scheduler/src/*'],
})

// Postgres-era suites (PGlite) of the trading path, whose SQL moves to D1 with
// the write coordinator in Phase 3. They move to shared/test/d1 then; until
// then they test SQL that no longer runs.
const awaitingTradingPort = [
  'bet-reply-comment-market',
  'linked-market-creation',
  'remove-contract-liquidity-pending',
  'unresolve-market-subsidy',
]

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: { baseUrl: __dirname, paths } }],
  },
  moduleNameMapper: pathsToModuleNameMapper(paths, {
    prefix: '<rootDir>/',
  }),
  testMatch: ['**/*.test.ts'],
  testPathIgnorePatterns: [
    '/node_modules/',
    ...awaitingTradingPort.map((name) => `/${name}\\.test\\.ts$`),
  ],
}
