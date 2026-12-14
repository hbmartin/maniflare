# Markets prototype performance

## Prototype results

**At 40 markets, reaching a question with an enabled Bet YES button took 49% less time on a cold desktop visit and 30% less time on a cold mobile visit.** Repeat visits improved by 59% and 39%, respectively. Every list size improved for both visit types on both devices.

On December 14, 2026 we compared two production builds on a local Worker. We recorded the main baseline before implementation. We later ran the supplemental interaction test on the same unchanged baseline build. These are lab measurements with synthetic accounts. The list and detail tests use a signed-in operator. The visual review uses an ordinary member.

Each timing cell shows the baseline and the prototype in milliseconds. The change column is for the median list-to-detail journey.

| Markets | Device  | Visit |          List |        Detail |         Journey | Change |     Journey p95 |          Back |
| ------: | ------- | ----- | ------------: | ------------: | --------------: | -----: | --------------: | ------------: |
|       5 | desktop | cold  | 319.2 → 173.7 | 177.9 → 176.7 |   498.9 → 353.4 | -29.2% |     547 → 409.8 |   74.7 → 66.2 |
|       5 | desktop | warm  | 225.1 → 120.3 |  117.4 → 84.1 |   342.9 → 210.4 | -38.6% |   367.5 → 230.8 |    101.3 → 69 |
|       5 | mobile  | cold  | 703.8 → 470.3 | 420.1 → 421.5 | 1,133.3 → 889.9 | -21.5% | 1,188.6 → 945.7 | 198.8 → 103.5 |
|       5 | mobile  | warm  | 398.4 → 250.7 | 266.2 → 215.1 |   665.9 → 469.9 | -29.4% |   702.3 → 615.7 |  166.8 → 88.4 |
|      40 | desktop | cold  | 335.6 → 178.5 | 365.8 → 176.6 |   704.5 → 361.9 | -48.6% |   778.7 → 415.1 |  116.5 → 76.4 |
|      40 | desktop | warm  | 276.6 → 139.5 |  290.9 → 89.4 |   568.4 → 231.8 | -59.2% |   658.4 → 250.4 |  140.3 → 71.2 |
|      40 | mobile  | cold  | 829.1 → 497.5 | 593.3 → 477.5 |   1,433.2 → 998 | -30.4% | 1,600 → 1,032.4 |   325 → 136.1 |
|      40 | mobile  | warm  | 539.3 → 282.8 | 396.9 → 280.1 |   936.8 → 567.8 | -39.4% |   1,041.6 → 597 |   302 → 117.7 |
|     200 | desktop | cold  | 323.2 → 171.9 |   355.3 → 165 |   689.5 → 335.4 | -51.3% |   728.9 → 382.4 |  121.9 → 66.1 |
|     200 | desktop | warm  | 274.9 → 132.8 |  283.1 → 86.8 |   555.8 → 225.7 | -59.4% |     595.5 → 243 |  138.1 → 67.8 |
|     200 | mobile  | cold  | 884.3 → 487.6 | 653.1 → 448.4 | 1,547.4 → 939.8 | -39.3% | 1,943.4 → 964.6 | 363.8 → 125.1 |
|     200 | mobile  | warm  | 586.5 → 268.5 | 442.4 → 258.5 | 1,026.5 → 527.3 | -48.6% | 1,187.6 → 546.3 | 336.9 → 109.3 |

## The 40-market list

| Device  | Visit | Requests |                JS bytes |       CLS p95 |
| ------- | ----- | -------: | ----------------------: | ------------: |
| desktop | cold  | 138 → 69 |   3,050,712 → 1,148,709 | 0.533 → 0.000 |
| desktop | warm  | 151 → 75 |   3,234,008 → 2,661,371 | 0.533 → 0.000 |
| mobile  | cold  | 123 → 70 | 2,682,919 → 1,417,291.5 | 0.000 → 0.000 |
| mobile  | warm  | 130 → 75 |   2,982,800 → 2,661,371 | 0.000 → 0.000 |

## Search, filtering and navigation

| Device  |        Search |        Filter |         Inbox | Idle work | Settled requests |      Settled JS bytes |
| ------- | ------------: | ------------: | ------------: | --------: | ---------------: | --------------------: |
| desktop | 353.4 → 231.5 | 229.2 → 108.2 |   48.6 → 34.3 | 2.4 → 0.2 |         176 → 74 | 3,643,582 → 2,661,371 |
| mobile  | 478.2 → 336.8 | 404.1 → 206.5 | 102.9 → 109.7 | 4.9 → 1.9 |         158 → 74 | 3,454,092 → 2,661,371 |

All 96 checks passed, including all four primary journey targets. Two mobile steps took slightly longer. Opening the first detail from five markets on a cold visit rose 1.4 ms. Opening Inbox by keyboard rose 6.8 ms. Both were within the timing tolerance. The full journey improved in all 12 scenarios.

The new list uses a single link per market and only two leading choices per multi-answer question. The browser prepares the shared detail code once on suitable connections. Strict proxy prefetching prevents speculative page renders for members. The measured changes reflect the combined implementation. These tests do not isolate the contribution of each change.

## Test conditions

The baseline is the production build of `5517939947f106d50e2140fdde5ce625366a0b59`. The local Worker uses disposable D1 data, Chromium 159.0.8154.6, Node 26.15.0 and an Apple M2 Pro. Both builds use the default instance branding, light mode and Los Angeles time. Desktop uses 1440 × 900 at native speed. Mobile uses 390 × 844, touch emulation and 4× CPU throttling. Network requests use loopback. Real devices and production networks will have different timings.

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

Run the same five `e2e/markets*` files on each revision in an isolated checkout with dependencies installed. Set a separate output directory for each revision. These tests reset the same local Worker state as the regular Playwright suite. Run them sequentially with no other suites or builds on the machine.

```sh
pnpm build
export E2E_PORT=8837 E2E_BRANDING=default
export MARKETS_REVISION="$(git rev-parse --short HEAD)" # Use a distinct label for a local diff
export MARKETS_RESULTS="$PWD/test-results/markets-performance/$MARKETS_REVISION"
pnpm exec playwright test --config e2e/markets-performance.config.ts
MARKETS_INTERACTIONS=1 pnpm exec playwright test --config e2e/markets-performance.config.ts
```

After both runs, set `BEFORE_DIR` and `AFTER_DIR` to the respective absolute output paths and compare them.

```sh
node --experimental-strip-types e2e/markets-report.ts "$BEFORE_DIR" "$AFTER_DIR"
```

The report command requires twenty distinct samples per group and exits with a failure if a check needs attention. Supply just the baseline directory to print the reference table. Each run also saves environment metadata, raw samples and two Chrome Performance traces from warm-up journeys.
