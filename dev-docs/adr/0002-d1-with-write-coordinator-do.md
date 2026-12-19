# D1 is the system of record; one Durable Object serializes every Mana movement

All relational data lives in one D1 database. Every command that moves **Mana** (bets, sells, limit-order fills and cancels, resolutions, loans, manalinks, transfers, tips, bounties, quest rewards, league payouts, grants) runs inside a single write-coordinator Durable Object, which reads from D1, runs the `common/` market math, and commits with one atomic D1 `batch()`. D1 has no interactive transactions, so serializing the writers is what replaces Postgres SERIALIZABLE isolation, `FOR UPDATE` locks, advisory locks and the in-process bet queues. At the target scale (a few thousand Members, about 10 bets/s) one coordinator has headroom.

## Considered Options

- **Per-market Durable Objects owning bets and orders, per-user wallet objects, D1 as a read projection.** Scales further, but balances span markets, so it needs sagas across objects and dual-store sync.
- **One "database" Durable Object holding all data.** True transactions and fast reads, but every read would funnel through one object and D1's tooling and read replicas would go unused.

## Consequences

The coordinator must hold an explicit async mutex, because a Durable Object interleaves requests while it awaits D1. If throughput ever falls short, the next step is dependency-keyed queues inside the coordinator, then sharding by market.

Writes that move no Mana stay outside the coordinator, even when they touch a Market it also writes. `updateContract` patches only the fields it is given (a `json_set` on `data`), the coordinator keeps no state between commands, and each command reads the Market fresh, so a write it doesn't serialize can't be lost or undone. That covers the `denormalize-answers` job (it refreshes `data.answers`, the copy kept for search and lists, and the next run corrects a copy that races a trade) and `poll-poll-resolutions` (the vote batch checks the deadline and resolution state, and the resolver writes only if its deadline and voter count still match the tally snapshot). A write that has to see the same Market state as a trade, or that moves Mana, goes through the coordinator. Only the coordinator advances a Market's revision (ADR 0009), so these writes leave it alone and broadcast without one. Edits of a Market and closing it once stayed outside too, but they now run in the coordinator, so their broadcasts carry the revision and a page can order them against its reads (ADR 0009).
