# D1 is the system of record; one Durable Object serializes every Mana movement

All relational data lives in one D1 database. Every command that moves **Mana** (bets, sells, limit-order fills and cancels, resolutions, loans, manalinks, managrams, tips, bounties, quest rewards, league payouts, grants) runs inside a single write-coordinator Durable Object, which reads from D1, runs the `common/` market math, and commits with one atomic D1 `batch()`. D1 has no interactive transactions, so serializing the writers is what replaces Postgres SERIALIZABLE isolation, `FOR UPDATE` locks, advisory locks and the in-process bet queues. At the target scale (a few thousand Users, about 10 bets/s) one coordinator has headroom.

## Considered Options

- **Per-market Durable Objects owning bets and orders, per-user wallet objects, D1 as a read projection.** Scales further, but balances span markets, so it needs sagas across objects and dual-store sync.
- **One "database" Durable Object holding all data.** True transactions and fast reads, but every read would funnel through one object and D1's tooling and read replicas would go unused.

## Consequences

The coordinator must hold an explicit async mutex, because a Durable Object interleaves requests while it awaits D1. If throughput ever falls short, the next step is dependency-keyed queues inside the coordinator, then sharding by market.
