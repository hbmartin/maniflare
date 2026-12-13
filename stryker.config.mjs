// Generate the ranges from named implementation boundaries so formatting or
// unrelated edits above the pilot do not move it onto different code.
import { readFileSync } from 'node:fs'

function range(file, start, end) {
  const lines = readFileSync(new URL(file, import.meta.url), 'utf8').split('\n')
  const first = lines.findIndex((line) => line.includes(start))
  const last = lines.findIndex((line, index) => index > first && line.startsWith(end))
  if (first < 0 || last < 0) throw new Error(`Cannot find mutation target in ${file}`)
  return `${file}:${first + 1}-${last}`
}

export default {
  testRunner: 'command',
  commandRunner: {
    command:
      "pnpm exec vitest run --project common --project backend calculate-cpmm.property.test.ts calculate-cpmm.test.ts send.test.ts -t 'weighted pool invariant|tiny positive|partial fills|linked CPMM trades|generated retries|sealed claim|settlement check|settlement ownership'",
  },
  coverageAnalysis: 'off',
  mutate: [
    range('common/src/fees.ts', 'const TAKER_FEE_CONSTANT', 'export const FLAT_TRADE_FEE'),
    range('common/src/calculate-cpmm.ts', 'const poolSideAfterPurchase =', '}'),
    range('common/src/calculate-cpmm.ts', '// Fill from matchedBet.', '}'),
    range(
      'backend/shared/src/email/consumer.ts',
      'function claimMessageId(',
      'function warnOutcomeUnknown('
    ),
  ],
  concurrency: 2,
  cleanTempDir: 'always',
  ignorePatterns: [
    '**/.env*',
    '**/.dev.vars*',
    '.pnpm-store',
    '.wrangler',
    'coverage',
    'web/.next',
    'web/.open-next',
  ],
  thresholds: { break: 0 },
  reporters: ['progress', 'clear-text'],
}
