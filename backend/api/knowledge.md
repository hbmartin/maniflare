# API Endpoints

The API's endpoints, served by the instance's Worker under `/api` through Hono
(`src/hono/`). The schema of every endpoint is in `common/src/api/schema.ts`.

## Key Concepts

- Each endpoint is typically implemented in its own file in `src/`.
- `src/worker-routes/<domain>.ts` maps endpoints to handlers, one map per
  domain (users, markets, trading, admin…), merged in `src/worker-routes.ts`.
  `worker/test/routes.test.ts` fails if a schema endpoint is in none of them.
- The data is in Cloudflare D1 (SQLite). `createSupabaseDirectClient()` from
  `shared/supabase/init` (the name is historical) returns the D1 facade, with
  pg-promise's methods and placeholders; see "Database" below.
- Endpoints that move mana run one at a time in the write coordinator, a
  Durable Object: declare `coordinated` on the endpoint in
  `common/src/api/schema.ts` (`true`, or a predicate of its props).
- Members only: every endpoint needs a signed-in, active User (a session
  cookie or an API key), except `createuser` (onboarding), which an invitee
  calls before they are a User.
- No response is cached: each is `Cache-Control: private, no-store`.
- `visibility` in the schema only picks the URL: `public` endpoints are at
  `/api/v0/<name>`, the others at `/api/<name>`.

## Adding a New API Endpoint

1. Add the endpoint's schema to `common/src/api/schema.ts`: props, return
   type, method (only GET and POST).
2. Write the handler in a new file in `backend/api/src`.
3. Register it in the domain's map in `backend/api/src/worker-routes/`.
4. If it moves mana, declare `coordinated` on it in `common/src/api/schema.ts`,
   and add it to the pinned list in `scripts/mana-coordination.test.mjs`.
5. Call it from a test in `worker/test/<domain>.test.ts` (`apiCall(who, name,
   props)` calls it the way the web client does).

```typescript
// backend/api/src/my-new-endpoint.ts
import type { APIHandler } from './helpers/endpoint'

export const myNewEndpoint: APIHandler<'my-new-endpoint'> = async (
  props,
  auth
) => {
  // auth.uid is the signed-in User
}

// common/src/api/schema.ts
'my-new-endpoint': {
  method: 'POST',
  visibility: 'public',
  props: z.object({ /* … */ }).strict(),
  returns: {} as { success: true },
},

// backend/api/src/worker-routes/<domain>.ts
import { myNewEndpoint } from '../my-new-endpoint'
// … in the domain's map:
  'my-new-endpoint': myNewEndpoint,
```

## Authentication and roles

The `auth` argument is the signed-in User: `auth.uid`, `auth.role` (`'admin'`,
`'mod'` or none) and `auth.creds.kind` (`'session'` or `'key'`). Check roles
with `throwErrorIfNotAdmin(auth)`, `throwErrorIfNotMod(auth)`, `isAdmin(auth)`
and `isMod(auth)` from `shared/helpers/auth`, and another User's role with
`getUserRole(pg, id)`.

## Database

```ts
import { createSupabaseDirectClient } from 'shared/supabase/init'

const pg = createSupabaseDirectClient()
const contractIds = await pg.map(
  `select id from contracts where creator_id = $1`,
  [userId],
  (r) => r.id as string
)
```

- SQL is SQLite. Timestamps are integers, epoch milliseconds: compare with
  numbers, never ISO strings, and use `NOW_MS` (`shared/db/sql`) for now.
- Placeholders follow pg-promise: `$1`, `$(name)`, and `:list`, `:csv`,
  `:json`, `:raw` modifiers. `= any($1)` is `in ($1:list)`.
- JSON columns (`data`): `data ->> '$.field'` reads a value; `data -> '$.x'`
  returns JSON text, so parse objects in JS. Booleans in JSON read as 0 and 1.
- Alias every aggregate a caller reads (`count(*) as count`): SQLite names an
  unaliased column by its text.
- There are no row locks or advisory locks. Mana-moving writes go through the
  coordinator; elsewhere use a compare-and-swap update, or `tx.assert` to
  abort the batch when a value changed since it was read.
- Inside a coordinator command, read everything first, then stage the writes:
  they commit in one atomic batch.
- `pg.multi` runs its statements as one atomic batch.
- The schema is `common/src/db/schema/` (Drizzle); `Row<'table'>` in
  `common/db/types` types a row.

## Best Practices

- For platform-wide constants like HOUSE_LIQUIDITY_PROVIDER_ID, check
  common/antes.ts first.
- Keep endpoint logic modular and reusable when possible.
- Use TypeScript types consistently to ensure type safety across the API.
- Use Zod schemas in `common/src/api/schema.ts` to define prop and return types for strong type checking.
- Use the `APIError` class from `api/helpers/endpoint` to throw standardized API errors.
- Use lowercase SQL keywords in queries. Don't capitalize SQL keywords.
- Never put values in the SQL with `${}`; pass them as the query's parameters.

### Schema Definition

We use Zod for defining our API schemas. This provides runtime type checking and automatic documentation generation.

#### Setting Defaults

When defining schemas, prefer setting defaults in the Zod schema rather than in the handler function. This ensures that the default values are documented and type-checked.

Example:

```typescript
props: z.object({
  limit: z.number().default(50),
  offset: z.number().default(0),
  // other properties...
}).strict(),
```

For `GET` endpoints, remember that query params arrive as strings. Use coercion/parsing in the schema for non-string fields, e.g. `z.coerce.number()` for numeric params and `coerceBoolean` for boolean params, so requests like `?limit=50&includePending=true` validate correctly.

### Data schema

Tables like contract_comments, contract_bets, contract_follows, etc, use two primary ids: contract_id, and an id specific to the table: comment_id, bet_id, or follow_id. Thus they have no primary 'id' column.

Thus to get a comment you would do:

```sql
select * from contract_comments where comment_id = $1
```

### Query Construction

For constructing SQL queries, we use custom SQL builder helper functions. These functions provide a more type-safe and maintainable way to build complex queries.

#### SQL Builder Functions

Use the sqlBuilder from `shared/supabase/sql-builder.ts` for constructing SQL queries with re-useable components. It has several helper functions for building SQL queries, including:

- `select`: Specifies the columns to select
- `from`: Specifies the table to query
- `where`: Adds WHERE clauses
- `orderBy`: Specifies the order of results
- `limit`: Limits the number of results
- `renderSql`: Combines all parts into a final SQL string

Example usage:

```typescript
const query = renderSql(
  select('*'),
  from('contracts'),
  where('creator_id = $1', [creatorId]),
  orderBy('created_time desc'),
  limit(limitValue)
)
```

Using these functions instead of string concatenation helps prevent SQL injection and makes queries easier to read and maintain.

## User Bans and Moderation

The ban system controls what actions users can perform. Bans and mod alerts are stored in the `user_bans` database table and checked server-side before allowing user actions.

### Ban Types

There are four ban types defined in `common/src/user.ts`:

| Ban Type        | What It Blocks                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `posting`       | Commenting, messaging, creating posts, adding answers, poll voting, sending managrams                   |
| `marketControl` | Creating/editing/resolving markets, hiding comments, adding/editing answers, poll voting, adding topics |
| `trading`       | Betting, managrams, liquidity changes, adding answers, poll voting                                      |
| `modAlert`      | **Does NOT block any actions** - used for warning messages to users with full audit history             |

Some actions are blocked by multiple ban types (e.g., `pollVote` is blocked by all three blocking types).

### How to Add Ban Checks to an Endpoint

For new endpoints that perform user actions, use the `onlyUsersWhoCanPerformAction` wrapper from `helpers/rate-limit.ts`:

```typescript
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'

export const myEndpoint: APIHandler<'my-endpoint'> = onlyUsersWhoCanPerformAction(
  'actionName', // Must be a key in getBanTypesForAction()
  async (props, auth, req) => {
    // Your endpoint logic here
  }
)
```

The action name must be registered in `getBanTypesForAction()` in `common/src/ban-utils.ts`:

```typescript
export function getBanTypesForAction(action: string): BanType[] {
  const actionMap: Record<string, BanType[]> = {
    comment: ['posting'],
    createMarket: ['marketControl'],
    trade: ['trading'],
    myNewAction: ['posting'], // Add your action here
    // ...
  }
  return actionMap[action] || []
}
```

### Manual Ban Checks

For more complex scenarios (e.g., checking bans inside a transaction), use manual checks:

```typescript
import { getActiveUserBans } from './helpers/rate-limit'
import { isUserBanned } from 'common/ban-utils'

const userBans = await getActiveUserBans(auth.uid)
if (isUserBanned(userBans, 'trading')) {
  throw new APIError(403, 'You are banned from trading')
}
```

### Endpoints Currently Using Ban Checks

**Using `onlyUsersWhoCanPerformAction` wrapper:**

- `create-market.ts` → `'createMarket'`
- `create-comment.ts` → `'comment'`
- `update-market.ts` → `'updateMarket'`
- `create-answer-cpmm.ts` → `'createAnswer'`
- `add-topic-to-market.ts` → `'addTopic'`

**Using manual ban checks:**

- `resolve-market.ts` → checks `marketControl`
- `unresolve.ts` → checks `marketControl`
- `hide-comment.ts` → checks `marketControl`
- `edit-answer.ts` → checks `marketControl`
- `add-liquidity.ts` → checks `trading`
- `remove-liquidity.ts` → checks `trading`
- `cast-poll-vote.ts` → checks all ban types via `getBanTypesForAction('pollVote')`
- `managram.ts` → checks via `canSendMana()` (posting + trading)

### Endpoints That Intentionally Skip Ban Checks

Some endpoints don't require ban checks because they don't represent user "actions" that could be abused:

- **`reaction.ts`** - Likes/dislikes are low-impact and can be removed; abuse is handled via other means
- **Read-only endpoints** (get-_, search-_, etc.) - No state changes

### Endpoints with Hidden Ban Checks (Deprecated Features)

These endpoints have ban checks but the restrictions are not shown in the UI ban descriptions (because the features are deprecated):

- **`add-bounty.ts`** - Checks `trading` ban (bounties are deprecated)

### Legacy Ban System

There is a legacy ban field `isBannedFromPosting` on the User object. During the migration period:

- Server-side checks use BOTH the new `user_bans` table AND the legacy field
- Example: `isUserBanned(userBans, 'posting') || user.isBannedFromPosting`

### Database Schema

Bans are stored in the `user_bans` table, defined with the other tables in the Drizzle schema (`common/src/db/schema/`). Each row has the User, the `ban_type` (`'posting'`, `'marketControl'` or `'trading'`), a reason, who made it and when, an `end_time` (null for a permanent ban), and `ended_at` and `ended_by` once it is lifted, by a Mod, by the User dismissing a mod alert, or by the hourly unban-users job (`'system'`). Times are epoch milliseconds.

Active bans are those where `ended_at is null and (end_time is null or end_time > NOW_MS)`.

### Mod Alerts

Mod alerts are stored in the `user_bans` table with `ban_type = 'modAlert'`. This provides:

- Full audit history (who sent which alerts, when they were dismissed, by whom)
- Consistent querying with other bans
- Multiple historical alerts can be tracked

When a user dismisses their mod alert, it sets `ended_by = user_id` and `ended_at = now()`.
When a mod clears a user's alert, it goes through the ban-user endpoint with `bans: { modAlert: false }`.

### Related Files

- `common/src/ban-utils.ts` - Ban checking utilities and action→ban type mapping
- `common/src/user.ts` - `BanType` and `UserBan` type definitions
- `backend/api/src/helpers/rate-limit.ts` - `getActiveUserBans()`, `onlyUsersWhoCanPerformAction()`
- `backend/api/src/ban-user.ts` - Admin endpoint to ban/unban users and send mod alerts
- `backend/api/src/get-user-bans.ts` - Endpoint to fetch user bans (mods get full data; self gets bans with mod identity hidden; public viewers get sanitized blocking bans — no reason, no mod identity, modAlerts omitted — so the Restricted badge can render)
- `backend/api/src/dismiss-mod-alert.ts` - User endpoint to dismiss their own mod alert
- `backend/scheduler/src/jobs/unban-users.ts` - Scheduled job to expire temporary bans
- `web/components/moderation/ban-banner.tsx` - User-facing banner showing bans and mod alerts
- `web/components/moderation/ban-modal.tsx` - Mod interface for managing bans and alerts
