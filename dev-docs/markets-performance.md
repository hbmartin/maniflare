# Markets performance

## Results

**With 40 markets, reaching a question with an enabled Bet YES button took 26.1% less time on cold desktop visits and 33.8% less on cold mobile visits.** Repeat visits improved by 44.6% on desktop and 40.5% on mobile.

On December 14, 2026 we compared two production builds on a local Worker. We recorded the main baseline before implementation. We later ran the supplemental interaction test on the same unchanged baseline build. These are lab measurements with synthetic accounts. The list and detail tests use a signed-in operator. The visual review uses an ordinary member.

Each timing cell shows the baseline and the redesign in milliseconds. The change column is for the median list-to-detail journey.

| Markets | Device  | Visit |          List |        Detail |         Journey | Change |     Journey p95 |          Back |
| ------: | ------- | ----- | ------------: | ------------: | --------------: | -----: | --------------: | ------------: |
|       5 | desktop | cold  | 319.2 → 168.9 | 177.9 → 138.2 |   498.9 → 306.6 | -38.5% |     547 → 334.4 |   74.7 → 60.3 |
|       5 | desktop | warm  | 225.1 → 119.6 |  117.4 → 82.1 |   342.9 → 210.5 | -38.6% |     367.5 → 227 |  101.3 → 61.8 |
|       5 | mobile  | cold  | 703.8 → 478.6 | 420.1 → 374.3 | 1,133.3 → 861.3 | -24.0% | 1,188.6 → 915.7 | 198.8 → 114.5 |
|       5 | mobile  | warm  | 398.4 → 309.1 | 266.2 → 190.8 |   665.9 → 502.9 | -24.5% |   702.3 → 568.6 |  166.8 → 96.2 |
|      40 | desktop | cold  | 335.6 → 258.6 | 365.8 → 251.6 |   704.5 → 520.9 | -26.1% |   778.7 → 620.4 | 116.5 → 123.3 |
|      40 | desktop | warm  | 276.6 → 203.4 | 290.9 → 122.4 |     568.4 → 315 | -44.6% |   658.4 → 368.2 | 140.3 → 137.3 |
|      40 | mobile  | cold  | 829.1 → 510.5 | 593.3 → 435.4 | 1,433.2 → 949.4 | -33.8% |   1,600 → 971.4 |   325 → 144.4 |
|      40 | mobile  | warm  | 539.3 → 315.1 | 396.9 → 233.6 |   936.8 → 557.4 | -40.5% | 1,041.6 → 616.6 |   302 → 127.8 |
|     200 | desktop | cold  | 323.2 → 186.6 | 355.3 → 149.1 |     689.5 → 334 | -51.6% |   728.9 → 371.3 |  121.9 → 82.8 |
|     200 | desktop | warm  | 274.9 → 141.6 |  283.1 → 95.3 |   555.8 → 238.7 | -57.1% |   595.5 → 274.7 |  138.1 → 80.3 |
|     200 | mobile  | cold  | 884.3 → 508.2 | 653.1 → 425.4 | 1,547.4 → 943.5 | -39.0% | 1,943.4 → 1,030 | 363.8 → 143.8 |
|     200 | mobile  | warm  | 586.5 → 316.1 | 442.4 → 234.5 | 1,026.5 → 552.3 | -46.2% | 1,187.6 → 567.4 | 336.9 → 132.4 |

## The 40-market list

| Device  | Visit | Requests |              JS bytes |       CLS p95 |
| ------- | ----- | -------: | --------------------: | ------------: |
| desktop | cold  | 138 → 68 | 3,050,712 → 1,062,172 | 0.533 → 0.000 |
| desktop | warm  | 151 → 73 | 3,234,008 → 2,186,714 | 0.533 → 0.000 |
| mobile  | cold  | 123 → 69 | 2,682,919 → 2,186,714 | 0.000 → 0.000 |
| mobile  | warm  | 130 → 73 | 2,982,800 → 2,186,714 | 0.000 → 0.000 |

## Search, filtering and navigation

| Device  |        Search |        Filter |        Inbox | Idle work | Settled requests |      Settled JS bytes |
| ------- | ------------: | ------------: | -----------: | --------: | ---------------: | --------------------: |
| desktop | 353.4 → 233.3 | 229.2 → 108.5 |  48.6 → 34.6 | 2.4 → 0.2 |         176 → 72 | 3,643,582 → 2,186,714 |
| mobile  | 478.2 → 300.7 | 404.1 → 222.8 | 102.9 → 89.9 | 4.9 → 2.2 |         158 → 72 | 3,454,092 → 2,186,714 |

All 96 checks passed, including all four primary journey targets. Across 240 measured journeys, all 12 scenario medians improved. One individual step was slower. Returning to the 40-market list on a cold desktop visit took 123.3 ms instead of 116.5 ms, a 6.8 ms increase within the 20 ms allowance.

In the first run with the new charts, My bets and help, the cold mobile detail step for five markets took 463 ms, above its 441 ms limit. Loading market tools on demand brought it to 456 ms. The final build separates plain text from the editor, moves preview descriptions to the server and keeps the full renderer for formatted content. That build measured 374.3 ms for the same step, compared with 420.1 ms originally.

The new list uses a single link per market and only two leading choices per multi-answer question. The browser prepares the shared detail code once on suitable connections. Strict proxy prefetching prevents speculative page renders for members. The measured changes reflect the combined implementation. These tests do not isolate the contribution of each change.

## Test conditions

The candidate is `8278e3848`. The baseline is the production build of `5517939947f106d50e2140fdde5ce625366a0b59`. The local Worker uses disposable D1 data, Chromium 159.0.8154.6, Node 26.15.0 and an Apple M2 Pro. Both builds use the default instance branding, light mode and Los Angeles time. Desktop uses 1440 × 900 at native speed. Mobile uses 390 × 844, touch emulation and 4× CPU throttling. Network requests use loopback. Real devices and production networks will have different timings.

The fixture creates three members, three binary questions and two multiple-choice questions through the Worker. It adds trades, a position for the reader, a follow and two comments. Older markets increase the database size to 40 and 200. The same binary question leads each list. A page displays up to 40 markets at a time.

Each size and device gets three untimed warm-up pairs and 20 measured pairs. A cold visit starts in a fresh signed-in browser context. A warm visit repeats in that context after returning to the list. Medians average the two middle values. p75 and p95 use nearest rank. All durations are in milliseconds.

- **List** ends when the target row has a link, visible height, a percentage and an available search input.
- **Detail** measures the subsequent click until the question, a percentage and an enabled, visible Bet YES button appear.
- **Journey** runs from navigation to that ready detail state, including the click. Each trial has its own total, so its median can differ from the sum of the two component medians.
- **Back** ends when the list meets the same readiness test.
- **Requests** count browser requests started before list readiness. **JS** sums decoded script bytes reported by resource timing at that point. Prefetches can be in flight. **CLS** records layout shifts without recent input up to list readiness.

A separate 40-market run measures searching for “lake”, loading the one-position filter URL, and activating Inbox from that filtered page. Keyboard activation keeps both versions comparable because the original mobile page overflowed the viewport and intercepted pointer actions during the test. Each device has 20 timed iterations after three warm-ups. One additional idle observation per device measures main-thread work over two seconds, starting one second after the list fills. Its resource counts and decoded script bytes are measured at the end of that interval.

## Acceptance criteria

The median journey should improve by at least 10% at 40 markets, on both devices, cold and warm. Other timing medians may increase by at most the larger of 5% or 20 ms. Request counts and decoded script bytes must stay flat or decrease. List p95 layout shift should be below 0.1. The idle check must stay under 300 ms of work in two seconds.

## Reproduce

Run the baseline first. Copy the five `e2e/markets*` files from the candidate into the baseline checkout and run the commands below in each isolated checkout with dependencies installed. For the last command on the candidate, set `BEFORE_DIR` to the absolute path of the baseline output directory. Set a separate output directory for each revision. These tests reset the same local Worker state as the regular Playwright suite. Run them sequentially with no other suites or builds on the machine.

```sh
pnpm build:ci
pnpm build
export E2E_PORT=8837 E2E_BRANDING=default
export MARKETS_REVISION="$(git rev-parse --short HEAD)" # Use a distinct label for a local diff
export MARKETS_RESULTS="$PWD/test-results/markets-performance/$MARKETS_REVISION"
pnpm exec playwright test --config e2e/markets-performance.config.ts
MARKETS_INTERACTIONS=1 pnpm exec playwright test --config e2e/markets-performance.config.ts
if [ -n "$BEFORE_DIR" ]; then
  node --experimental-strip-types e2e/markets-report.ts "$BEFORE_DIR" "$MARKETS_RESULTS"
else
  node --experimental-strip-types e2e/markets-report.ts "$MARKETS_RESULTS"
fi
```

The report command requires twenty distinct samples per group and exits with a failure if a check needs attention. Supply just the baseline directory to print the reference table. Each run also saves environment metadata, raw samples and two Chrome Performance traces from warm-up journeys.
