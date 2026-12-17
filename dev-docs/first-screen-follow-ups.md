# First-screen follow-ups

Noticed while building PR #182 ("Put markets and the bet on a phone's first screen") and reviewing #178–#182, and left out of them. Written 2026-12-17. The speed budgets, the pinned market header and the bet bar's header height were fixed in the review-fixes PR that followed; what's below is still open.

## 1. e2e only sees market pages as an Admin

`e2e/serve.mjs` lists almost every `ui-*` Member in `INITIAL_ADMIN_EMAILS`, so they all join as Admins. As a result, nearly every market-page test sees "Manage ▾", the Admin-marked items and the answer-edit pencils, never the plain Member's view:

- ⋯ with See info, Report, Block;
- no pencil on others' answers;
- Duplicate and Add liquidity in ⋯ rather than in Manage.

Only `layout-invitee`, who joins on an invitation, is not an Admin.

Add a step, or a small spec, where an invited (non-Admin) Member opens someone else's market and checks:

- ⋯ is there and Manage is not;
- its items;
- the bet bar and two-answer rows behave the same.

## 2. The market page is still over its speed budget

After the review fixes, the market route adds 245 KiB to the shared code on a first load (`pnpm check:client-budget`), down from 305 KiB. A cold browser fetches 302 KiB beyond the shared code, because the chart and, on a tall screen, the tabs load on mount. The target is 120 KiB. `ROUTE_CEILING_KIB` (305) covers both measures, so the manifest check has room the cold check doesn't.

Lighthouse (mobile, signed in) is too noisy to compare builds with three runs: the same build gave an LCP of 4.2–5.7 s and a TBT of 93–252 ms. Per-script costs are steadier. The longest tasks are hydration: React (`framework`) and the page's own chunk.

Next places to look:

- `web/.next/static/chunks/8756-*.js` (chart helpers and the bets table's filter, 26 KiB) and `2355-*.js` (bet maths and the amount input, 24 KiB) still load with the page.
- The bounty panel's chunk (`354-*.js`, 10 KiB) loads on every market, though only bounty markets show it.
- Compare builds with more runs, alternating before and after, on an otherwise idle machine.

## 3. Migrations that change a stored shape

Migration 0029 rewrote rich-text content as plain text (ADR 0008). Production had no rich-text rows left, so nothing broke. But the rehearsal wouldn't have caught a Worker that couldn't read the other shape:

- `scripts/rehearse-d1-upgrade.mjs` (around lines 185–189) gives the previous Worker its own copy of the migrated state. So nothing the previous Worker writes during a deploy, in the old shape, reaches the candidate, and the reverse.
- Its smoke step calls the API only. It never renders a page, which is where a changed shape shows.

Before the next migration that changes what a column holds (not just adds one):

- Have the rehearsal run both Workers against one state, interleaving a write from each, then read each write back with the other Worker.
- Render the pages that show the changed content (for 0029, a market page and its comments) in the smoke step.
- Decide, in an ADR, whether such migrations need a release that reads both shapes first.
