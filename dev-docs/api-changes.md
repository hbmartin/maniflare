# Deliberate changes to the public API

Maniflare's endpoints at `/api/v0` began as Manifold's. Where a response lost a field on purpose, it is listed here, so a client that read it knows it won't come back.

## `get-user-calibration`

Performance shows Betting profit (all time and over the last 12 months) and Calibration, and nothing else. The endpoint stopped computing what it no longer shows:

- `performanceStats`: `totalVolume`, `winRate`, `totalMarkets`, `resolvedMarkets`, `volatility`, `sharpeRatio` and `maxDrawdown`.
- `portfolioHistory`: use `get-user-portfolio-history`, whose points carry `profit`.
- `profitByTopic`: the Leaderboard ranks Betting profit within a topic (`club-leaderboard` with `topicId`).

It added `calibration.markets`, `calibration.brierScore` and `performanceStats.live`, the live figures `totalProfit` comes from.

## Kept

`get-user-portfolio-history` points still carry `profit`, the snapshot's Betting profit (`balance + investmentValue − totalDeposits`). It is worked out when read, since snapshots no longer store it.
