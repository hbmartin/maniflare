# A Market's revision orders a page's reads and live updates

A Market page shows a read of the Market (`markets-by-ids`, or `get-contract` on the server), then applies what it hears on the Market's topics: `contract/<id>`, `/new-answer` and `/updated-answers`. A broadcast can arrive after a read that already includes it, because each command in the write coordinator broadcasts once it has committed and released the lock (ADR 0002), and reads don't go through the coordinator. A trade's broadcast replayed over a newer read showed the Chance from before the read. Two components reading one Market at different times also shared a cache that kept whichever read landed last.

Each Market has a revision, `contracts.revision`, which starts at 0. Every command in the write coordinator that a page hears of reads it, writes it plus one in the command's batch, and sends that number with each of its broadcasts, in `data.revision`, beside the update rather than in it. Those commands are bets and sells, resolutions and unresolves, added answers, added and removed liquidity, the drizzle of pending liquidity, bounties, poll votes, the coordinated Market edits and the house subsidy. The coordinator runs one command at a time and nothing else writes the column, so plus one is exact, as for an answer's `resolutionRevision`. A read carries the revision with the Market, in the same batch as its answers, so the number matches what the read holds.

A page drops a broadcast whose revision is at or below the revision of the read it holds: it reports a write the read already includes. A broadcast never raises the held revision, so each of a write's several broadcasts, which share a number, applies. A read applies unless its revision is below the one held, even if a newer read was asked for, and then replays what was heard while it was out. The in-memory cache that hooks of one key share keeps the newest value. Market rows take the revision from their snapshots and drop the same broadcasts.

Writes outside the coordinator (answer and question edits, Topics, closing a Market, comment counts, the `denormalize-answers` job) leave the revision alone and broadcast without one. Their broadcasts always apply, as before: they patch fields the coordinated writes don't send, and Topics have their own `groupSlugsRevision`. A new Market starts at 0, and the admin flags that delete-market and super-ban set don't advance it.

## Considered Options

- **Replay only what is heard while a read is out (#202).** This kept a broadcast from being lost under a read, but applied again one the read already had.
- **Compare `lastUpdatedTime`.** Uncoordinated writes set it too, and it comes from a clock rather than from the order of commits.
- **A version per field or per answer.** More exact, but every write would have to know which fields it changed, and a Market's answers move together when they sum to one.
- **Advance it on every write, coordinated or not.** An uncoordinated write can't read and advance the number without racing the coordinator, and a page would then drop that write's broadcast whenever a later read raced it.

## Consequences

Each broadcast helper takes the revision as a required argument, so a new call site has to say whether it has one. A new coordinated command that changes what a page shows of a Market advances the revision and sends it; one that forgets is caught by `worker/test/realtime.test.ts` only for the writes it covers.

The revision orders broadcasts against reads, not against each other. Broadcasts of two writes made after the held read still apply in the order they arrive, so a late trade broadcast can briefly show an older Chance, as before this change, until the next write or the read after a reconnect.

A Market in a list (search, feeds) takes its answers from `data.answers`, the copy `denormalize-answers` refreshes, while its revision comes from the column. Until the row's snapshot or the page's read lands, which each does once it follows the topics, a broadcast at or below that revision drops out even if the copy doesn't include its write yet.
