// Run with node --experimental-strip-types e2e/markets-report.ts BEFORE_DIR [AFTER_DIR].
// Input directories are local benchmark output, never a production data source.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

type Sample = { trial: number; size: number; device: string; cache: string } & Record<
  string,
  unknown
>
type Stats = Record<string, number[]>
function summarize(samples: Sample[], fields: string[]) {
  if (samples.length !== 20 || new Set(samples.map((s) => s.trial)).size !== 20)
    throw new Error('Expected twenty distinct measured trials')
  const stats: Stats = {}
  for (const field of fields) {
    const numbers = samples.map((s) => Number(s[field])).sort((a, b) => a - b)
    if (!numbers.every(Number.isFinite)) throw new Error('Invalid ' + field)
    stats[field] = [(numbers[9] + numbers[10]) / 2, numbers[14], numbers[18]]
  }
  return stats
}

function report(path: string) {
  const raw = readFileSync(join(path, 'samples.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s) as Sample)
  const ops = JSON.parse(readFileSync(join(path, 'interactions.json'), 'utf8')) as (Sample & {
    mobile: boolean
  })[]
  const result: Record<string, Stats> = {}
  for (const device of ['desktop', 'mobile']) {
    for (const size of [5, 40, 200]) {
      for (const cache of ['cold', 'warm']) {
        result[[device, size, cache].join(' ')] = summarize(
          raw.filter((r) => r.device === device && r.size === size && r.cache === cache),
          ['list', 'detail', 'journey', 'back', 'requests', 'js', 'cls']
        )
      }
    }
    result[device + ' interactions'] = summarize(
      ops
        .filter((r) => r.mobile === (device === 'mobile'))
        .map((r) => ({ ...r, trial: Number(r.i) })),
      ['search', 'filter', 'inbox', 'idle', 'requests', 'js']
    )
  }
  return result
}
const [before, after] = process.argv.slice(2)
const base = report(before)
const next = after ? report(after) : undefined
console.log(
  '| Scenario | Measurement | Baseline median | p75 | p95 | Candidate median | p75 | p95 | Change | Check |'
)
console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|---|')
for (const [scenario, stats] of Object.entries(base)) {
  for (const [key, values] of Object.entries(stats)) {
    const reference = values[0]
    const candidate = next?.[scenario][key]
    // These three readings are taken once per device before the timed
    // interactions. Repeating them alongside each trial does not give a distribution.
    const single = scenario.endsWith(' interactions') && ['idle', 'requests', 'js'].includes(key)
    const change =
      candidate && reference ? ((candidate[0] / reference - 1) * 100).toFixed(1) + '%' : '—'
    let ceiling = reference + Math.max(20, reference * 0.05)
    if (key === 'journey' && scenario.includes(' 40 ')) ceiling = reference * 0.9
    if (key === 'requests' || key === 'js') ceiling = reference
    const ok =
      !candidate ||
      (key === 'cls'
        ? candidate[2] < 0.1
        : key === 'idle'
          ? candidate[2] < 300
          : candidate[0] <= ceiling)
    if (!ok) process.exitCode = 1
    const digits = key === 'cls' ? 3 : 1
    const display = (v: number, i: number) => (single && i > 0 ? '—' : v.toFixed(digits))
    const cols = [
      scenario,
      key,
      ...values.map(display),
      ...(candidate?.map(display) ?? ['—', '—', '—']),
      change,
      !candidate ? '—' : ok ? 'Pass' : 'Check',
    ]
    console.log('| ' + cols.join(' | ') + ' |')
  }
}
