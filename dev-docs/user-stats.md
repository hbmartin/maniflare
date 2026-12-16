# Live user stats (`user_stats`)

Per-user counters kept by the database, in the same write as the change that moves them. The first one is **trades**, shown on the profile and used by the Trades Placed trophy. The pattern is meant for more counters later.

## How trades are counted

**What counts:** a `contract_bets` row whose filled `amount` is not zero, not placed through the API, and not a redemption.

- A limit order counts once, when it first fills. A partly filled order counts, including one that is later cancelled.
- A market buy or sell counts at once.
- The sell legs that automatically redeem a full set of a multiple-choice market don't count. They are flagged `isAutoRedemption` in `data` (set in `redeem-shares.ts`), because `redeem-shares` itself needs them stored as ordinary sells to work out holdings.

**Table:** `user_stats` holds one row per Member with their trade count. Only the triggers write it.

**Triggers** (`migrations/0001_views_triggers.sql`): row-level triggers on `contract_bets` for insert, update and delete do the counting.

- An update counts as the old row removed and the new row added. Later fills, cancellations and expiries leave the count unchanged and write nothing.
- The migration tests (`backend/shared/src/db/migrations.test.ts`) cover trades, redemptions, API bets, empty orders, fills, updates and deletes.

There is no backfill. An instance starts with no bets, so the triggers have counted every trade from the first one.

## Reading it

`getUserTrades` (`backend/shared/src/user-stats.ts`) returns a Member's count and their competition rank among every Member with a trade, in one statement. A Member with no trades has no rank.

`get-user-achievements` reads trades this way. Its other ranks come from the `mv_ach_*` tables, which a nightly job rebuilds.
