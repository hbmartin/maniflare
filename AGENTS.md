Hello this is a short guide to coding on Maniflare, a fork of Manifold that runs on Cloudflare! It was written to provide context to Claude, so he can know how to code for us. `GLOSSARY.md` defines the domain terms, and `dev-docs/adr/` records the design decisions.

**Architecture checks.** Run `pnpm verify --affected --plan` to see which checks a diff selects, and `pnpm verify --affected` to run them. CI checks resolved package imports and cycles, live entry points, and mechanical lint rules. See `dev-docs/local-development.md` for the full checks and replay commands.

**Production deployments.** Cloudflare Workers Builds deploys `martins.club` when a pull request merges to `main`, with the settings in `dev-docs/self-hosting.md` ("Deploy on every merge"). GitHub blocks direct pushes to `main`, but a merge doesn't wait for CI: check that a pull request's checks passed on an up-to-date branch before merging it. The merge authorizes the automatic deployment. Manual deployments still require a pull request covering the changes and explicit Operator approval before deployment starts. `https://martins.club/api/health` reports the live version and its commit tag: check it against `main` before diagnosing production behavior.

Our code is all Typescript and split into a few packages. At the top level, there are these code directories:

- common
- web
- backend
- client-common (client code shared by web)
- worker (the Cloudflare Worker's entry points, Durable Object and Workflow classes, and the Worker tests)
- migrations (D1 migrations)
- e2e (Playwright tests against the built Worker)
- installer (a separate Worker that sets up Email Sending for a new instance, then hands off to the Deploy button; it imports nothing from the other packages)

Common has lots of type definitions for our data structures, like Contract and User. It also contains many useful utility functions. We try not to add package dependencies to common.

Common, web and backend should be completely isolated in their imports, i.e. they should not import files from each other, except web and backend are allowed to import from common. Common cannot import from web or backend, and web and backend cannot import from each other. Only worker imports from both.

Web contains our front end code in React and Next.js (the pages router). We use tailwind for styling. Next.js is pinned to 16.4 (see ADR 0001), which may be newer than what you know: its docs are in `node_modules/next/dist/docs/`.

Web can be broken down into

- pages
- components
- hooks
- lib

Pages define the routes and what is visible on each.
Components have reusable react components organized by which feature uses them (e.g. bet subdirectory contains components for betting), or by their function (e.g. buttons subdirectory contains a variety of buttons).
Hooks contain react hooks used across components. We often define several related hooks in one file. For example, use-bets.ts has `useBetsOnce`, `useContractBets`, `useOrderUpdates`, and a few others.
Lib has common utility functions specific to the client as well as the service layer to communicate with our api, and authentication.

Everything runs in one Cloudflare Worker: `worker/fetch.ts` sends `/api`, `/ws` and `/media` to the API (Hono) and everything else to the Next.js app (OpenNext). The backend is further split into:

- shared
- api
- scheduler

Shared has common utility and database functions used across the other directories, the logic of the Durable Objects (the write coordinator in `shared/coordinator`, realtime in `shared/realtime`), email (`shared/email`) and the scheduled jobs' catalog (`shared/jobs/catalog.ts`).
Api defines all the endpoints of our server.
Scheduler holds the scheduled jobs (tasks that execute on a time interval). The Worker's cron trigger fires every minute and starts the jobs that are due (`scheduler/src/dispatch.ts`); long ones run as a Workflow.

Each can import from shared and api. Scheduler should not be referenced, except internally (the Worker loads it). None of these should import from web.

The schema of the database (Cloudflare D1, SQLite) is in `common/src/db/schema/` (Drizzle). After changing it, `pnpm db:generate` writes a migration to `migrations/`.

---

Here's an example component from web in our style (`web/components/nav/manifold-logo.tsx`):

```ts
import Link from 'next/link'
import clsx from 'clsx'

import { isAprilFools } from 'common/util/time'
import { LogoIcon } from 'web/components/icons/logo-icon'
import { useUser } from 'web/hooks/use-user'
import { useInstance } from 'web/lib/instance'

export function ManifoldLogo(props: { className?: string; twoLine?: boolean }) {
  const { className } = props
  const user = useUser()
  const { name } = useInstance()
  const aprilFools = isAprilFools()

  return (
    <div className="flex items-center gap-2">
      <Link
        href={user ? '/home' : '/'}
        className={clsx(
          'group flex w-full flex-row items-center gap-0.5 px-1 outline-none',
          className
        )}
      >
        {aprilFools ? (
          <JesterHatLogoSvg className="h-10 w-10 shrink-0 transition-transform group-hover:rotate-12" />
        ) : (
          <LogoIcon
            className="h-10 w-10 shrink-0 stroke-indigo-700 transition-transform group-hover:rotate-12 dark:stroke-white"
            aria-hidden
          />
        )}
        <div className="text-xl font-thin text-indigo-700 dark:text-white">
          {name.toUpperCase()}
        </div>
      </Link>
    </div>
  )
}
```

---

We prefer to have many smaller components that each represent one logical unit, rather than one very large component that does everything. Then we compose and reuse the components.

It's best to export the main component at the top of the file. We also try to name the component the same as the file name (manage-user.tsx exports ManageUser) so that it's easy to find.

Every page renders on request, as the signed-in Member: there is no static generation or ISR. A page gets its data in `getServerSideProps`, wrapped in `withServerApi`, which hands it the API as the Member whose request it is (in the Worker the API runs in-process). A 401 goes to sign-in and a 404 to the page's 404. Here's `links.tsx`:

```ts
import { withServerApi } from 'web/lib/api/server-api'
// More imports...

export const getServerSideProps = withServerApi(async (_ctx, api) => {
  const [user, { manalinks, claims }] = await Promise.all([
    api('me', {}),
    api('get-my-manalinks', {}),
  ])
  const claimsByLinkId = groupBy(claims, (c) => c.manalinkId)
  const userLinks = manalinks.map((l) => ({
    link: l,
    claims: claimsByLinkId[l.slug] ?? [],
  }))
  return { props: { user, userLinks } }
})
```

---

If we are calling the API on the client, prefer using the `useAPIGetter` hook:

```ts
export const YourTopicsSection = (props: {
  user: User
  className?: string
}) => {
  const { user, className } = props
  const { data, refresh } = useAPIGetter('get-followed-groups', {
    userId: user.id,
  })
  const followedGroups = data?.groups ?? []
  ...
```

This stores the result in memory, and allows you to call refresh() to get an updated version.

---

We frequently use `usePersistentInMemoryState` or `usePersistentLocalState` as an alternative to `useState`. These cache data. Most of the time you want in memory caching so that navigating back to a page will preserve the same state and appear to load instantly.

Both are built on `usePersistentState` (`client-common/src/hooks/use-persistent-state.ts`), with a different place to keep values:

- `usePersistentInMemoryState(initialValue, key)` returns `[state, setState]`. It keeps the values themselves in a module-level store for the page session.
- `usePersistentLocalState(initialValue, key)` returns `[state, setState, ready]`. It keeps values in localStorage. While hydrating it shows `initialValue` with `ready` false, then the stored value and `ready: true` together; later mounts get both on their first render. Writes reach localStorage in a batch a moment later, and at once when the page is hidden or closed (`web/lib/util/persistent-local.ts`).

Each component keeps its own copy: a later mount with the same key starts from the last value set, but mounted components don't see each other's changes. The setter has a stable identity, runs an updater function once and writes straight away. An explicit value is written even if it equals the component's current value. A functional updater that returns the same value skips both the write and render. Tabs flush batched local state independently. Once the component unmounts, setting does nothing: a request that lands late can't overwrite a newer mount's value. Stored `false`, `0`, `''` and `null` are kept.

```ts
const [sort, setSort] = usePersistentInMemoryState<Sort>(DEFAULT_SORT, 'bets-sort')
setSort((prev) => ({ ...prev, direction: 'desc' })) // a new object, never prev changed in place
```

---

When organizing imports, we put the external libraries at the top, followed by a new line, and then our internal imports.

```ts
import { useState } from 'react'
import { keyBy } from 'lodash'

import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useUser } from 'web/hooks/use-user'
```

For live updates, we use websockets: the same-origin `/ws`, served by the `Realtime` Durable Object, which needs a session. Topics that carry one Member's data (`private-user/`, `user-notifications/`, `user-notification-status/`) are only followed by that Member's own sockets. In `use-api-subscription.ts`, we have this hook:

```ts
import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
export function useApiSubscription(opts: SubscriptionOptions) {
  useEffect(() => {
    const ws = client
    if (ws != null) {
      if (opts.enabled ?? true) {
        ws.subscribe(opts.topics, opts.onBroadcast).catch(opts.onError)
        return () => {
          ws.unsubscribe(opts.topics, opts.onBroadcast).catch(opts.onError)
        }
      }
    }
  }, [opts.enabled, JSON.stringify(opts.topics)])
}
```

In `use-bets`, we have this hook to get live updates with useApiSubscription:

```ts
export const useContractBets = (
  contractId: string,
  opts?: APIParams<'bets'> & { enabled?: boolean }
) => {
  const { enabled = true, ...apiOptions } = {
    contractId,
    ...opts,
  }
  const optionsKey = JSON.stringify(apiOptions)

  const [newBets, setNewBets] = usePersistentInMemoryState<Bet[]>([], `${optionsKey}-bets`)

  const addBets = (bets: Bet[]) => {
    setNewBets((currentBets) => {
      const uniqueBets = sortBy(uniqBy([...currentBets, ...bets], 'id'), 'createdTime')
      return uniqueBets.filter((b) => !betShouldBeFiltered(b, apiOptions))
    })
  }

  const isPageVisible = useIsPageVisible()

  useEffect(() => {
    if (isPageVisible && enabled) {
      api('bets', apiOptions).then(addBets)
    }
  }, [optionsKey, enabled, isPageVisible])

  useApiSubscription({
    topics: [`contract/${contractId}/new-bet`],
    onBroadcast: (msg) => {
      addBets(msg.data.bets as Bet[])
    },
    enabled,
  })

  return newBets
}
```

---

Here are all the topics we broadcast, from `backend/shared/src/websockets/helpers.ts`. A broadcast goes out after the write that caused it commits, never for a write that fails.

```ts
export function broadcastUpdatedPrivateUser(userId: string) {
  // don't send private user info because it's private and anyone can listen
  broadcast(`private-user/${userId}`, {})
}

export function broadcastUpdatedUser(user: Partial<User> & { id: string }) {
  broadcast(`user/${user.id}`, { user })
}

export function broadcastNewBets(contractId: string, visibility: Visibility, bets: Bet[]) {
  const payload = { bets }
  broadcastMulti([`contract/${contractId}/new-bet`], payload)

  if (visibility === 'public') {
    broadcastMulti(['global', 'global/new-bet'], payload)
  }

  const newOrders = bets.filter((b) => b.limitProb && !b.isFilled) as LimitBet[]
  broadcastOrders(newOrders)
}

export function broadcastOrders(bets: LimitBet[]) {
  if (bets.length === 0) return
  const { contractId } = bets[0]
  broadcast(`contract/${contractId}/orders`, { bets })
}

export function broadcastNewComment(
  contractId: string,
  visibility: Visibility,
  creator: User,
  comment: ContractComment
) {
  const payload = { creator, comment }
  const topics = [`contract/${contractId}/new-comment`]
  if (visibility === 'public') {
    topics.push('global', 'global/new-comment')
  }
  broadcastMulti(topics, payload)
}

export function broadcastNewContract(contract: Contract, creator: User) {
  const payload = { contract, creator }
  if (contract.visibility === 'public') {
    broadcastMulti(['global', 'global/new-contract'], payload)
  }
}

export function broadcastNewSubsidy(contractId: string, visibility: Visibility, amount: number) {
  const payload = { amount }
  const topics = [`contract/${contractId}/new-subsidy`]
  if (visibility === 'public') {
    topics.push('global', 'global/new-subsidy')
  }
  broadcastMulti(topics, payload)
}

export function broadcastUpdatedContract(
  visibility: Visibility,
  contract: Partial<Contract> & { id: string }
) {
  const payload = { contract }
  const topics = [`contract/${contract.id}`]
  if (visibility === 'public') {
    topics.push('global', 'global/updated-contract')
  }
  broadcastMulti(topics, payload)
}

export function broadcastNewAnswer(answer: Answer) {
  const payload = { answer }
  const topics = [`contract/${answer.contractId}/new-answer`]
  // TODO: broadcast to global. we don't do this rn cuz too lazy get contract visibility to filter out unlisted
  broadcastMulti(topics, payload)
}

export function broadcastUpdatedAnswers(
  contractId: string,
  answers: (Partial<Answer> & { id: string })[]
) {
  if (answers.length === 0) return

  const payload = { answers }
  const topics = [`contract/${contractId}/updated-answers`]
  // TODO: broadcast to global
  broadcastMulti(topics, payload)
}
```

---

`scripts/` holds deployment and verification tools. Migration rehearsals use disposable local D1 state. To look at or fix data, query D1 with Wrangler (`pnpm exec wrangler d1 execute DB --remote --command "select ..."`, or `--local` for the local copy), or add an Admin endpoint and page for anything an Operator will need again.

---

Our backend is mostly a set of endpoints. We create new endpoints by adding to the schema in `common/src/api/schema.ts`. `visibility` only picks the URL: `public` endpoints are at `/api/v0/<name>`, the others at `/api/<name>`. There is no auth or cache setting: every endpoint gets the signed-in Member, and no response is cached.

E.g. Here is the bet schema:

```ts
  bet: {
    method: 'POST',
    visibility: 'public',
    returns: {} as CandidateBet & { betId: string },
    props: z
      .object({
        contractId: z.string(),
        amount: z.number().gte(1),
        replyToCommentId: z.string().optional(),
        limitProb: z.number().gte(0.01).lte(0.99).optional(),
        expiresAt: z.number().optional(),
        // Used for binary and new multiple choice contracts (cpmm-multi-1).
        outcome: z.enum(['YES', 'NO']).default('YES'),
        //Multi
        answerId: z.string().optional(),
        dryRun: z.boolean().optional(),
      })
      .strict(),
  },
```

Then, we define the bet endpoint in `backend/api/src/place-bet.ts`

```ts
export const placeBet: APIHandler<'bet'> = async (props, auth) => {
  const isApi = auth.creds.kind === 'key'
  if (props.dryRun) return await dryRunBet(props, auth.uid, isApi)
  return await placeBetMain(props, auth.uid, isApi)
}
```

And finally, you need to register the handler in its domain's map in `backend/api/src/worker-routes/` (here `trading.ts`). `worker/test/routes.test.ts` fails if an endpoint in the schema is in none of them.

```ts
import { placeBet } from '../place-bet'
...

export const tradingHandlers: Handlers = {
  bet: placeBet,
  ...
}
```

Declare an endpoint that moves mana with `coordinated` in `common/src/api/schema.ts`, and add it to the list `scripts/mana-coordination.test.mjs` pins. The write coordinator runs those changes one at a time and commits each in one atomic batch. Use a predicate for mixed read and write routes, such as bet previews. Every endpoint needs a signed-in, active Member (the instance is members-only), except `createuser`. Each domain has a test in `worker/test/<domain>.test.ts` that calls its endpoints through the Worker.

---

Our database is Cloudflare D1 (SQLite). We access it with:

```ts
const pg = createSupabaseDirectClient()
```

The name is historical: it returns our D1 facade (`backend/shared/src/db`), which has pg-promise's methods (`one`, `oneOrNone`, `many`, `manyOrNone`, `none`, `map`, `multi`, `tx`) and placeholders (`$1`, `$(name)`, `:list`, `:csv`, `:json`, `:raw`). The client (code in web) can't reach the database: it calls an endpoint.

Example:

```ts
export const getUniqueBettorIds = async (contractId: string, pg: SupabaseDirectClient) => {
  const res = await pg.manyOrNone(
    `
      select
          distinct user_id
      from contract_bets
        where contract_id = $1`,
    [contractId]
  )
  return res.map((r) => r.user_id as string)
}
```

Writing SQL for SQLite:

- Timestamps are integers, epoch milliseconds. Compare them with numbers, never ISO strings, and use `NOW_MS` from `shared/db/sql` for the current time.
- `= any($1)` is `in ($1:list)`; `unnest` is `json_each`.
- In JSON columns (`data`), `->>` reads a value; `->` returns JSON text, so parse objects in JS. JSON booleans read as 0 and 1.
- Alias every aggregate you read by name (`count(*) as count`): SQLite names an unaliased column by its text.
- There are no `for update` row locks or advisory locks. Changes that move mana go through the write coordinator. Elsewhere, guard a read-modify-write with a compare-and-swap update, or with `tx.assert(sql)`, which aborts the transaction's batch when its query returns a row.
- Inside the coordinator, a transaction reads first and then stages its writes, which commit together in one batch: a write's result can't be awaited mid-transaction.
- `pg.multi` runs its statements as one atomic batch.

In tests, `testDatabase()` from `shared/test/d1` gives a real D1 schema on node:sqlite for the unit tests (Vitest).

### React rules: render loops and render cost

/create once rendered about 2,400 times a second, forever, from the moment it loaded. `useListGroupsBySlug(params?.groupSlugs ?? [])` passed a new `[]` on every render. The hook's effect depended on it, so it ran after every render and set state to the result, which caused another render. A shortcut in `listGroupsBySlug` (`if (!groupSlugs.length) return []`) made each pass instant. In production React doesn't stop a loop like this; it just burns a core. Each render also did avoidable work, which the loop multiplied. These rules come from that.

1. Never pass a fresh `[]` or `{}` into a hook that might depend on it. Pass `undefined` or a module constant. Lint enforces the commonest forms (`.eslintrc.hook-args.js`).

   ```ts
   useListGroupsBySlug(params?.groupSlugs ?? []) // a new array every render
   useListGroupsBySlug(params?.groupSlugs) // the hook treats undefined as none
   ```

2. Effect dependencies are primitives or keys built from them. An array, object or `getJSON()` result computed while rendering is new every time.

   ```ts
   useEffect(load, [answers]) // answers = answer ? [answer] : []
   useEffect(load, [answers.map((a) => a.id).join(',')])
   ```

   React compares dependency entries individually. A fallback for the entire dependency list, such as `useMemo(compute, deps ?? [])`, is safe.

   A hook that takes an array or object keys its effect on `JSON.stringify` of it, as `useAPIGetter` and `useAsyncData` do.

3. An effect that sets state to a new object or array must not depend on anything that changes on every render. That's an endless loop.

4. An async effect only sets state if it's still current. Use a cancelled flag in the cleanup (`useAsyncData`) or a generation counter (`useAPIGetterWithCall`). Keep callbacks out of the dependencies by wrapping them in `useEvent`; React 19.0 has no `useEffectEvent`.

5. To follow an editor or other outside object, subscribe to its events in an effect. Don't depend on something read from it during render.

   ```ts
   useEffect(() => {
     if (!editor) return
     const update = () => onChange(editor.getJSON())
     editor.on('update', update)
     return () => {
       editor.off('update', update)
     }
   }, [editor])
   ```

6. `useState(expensive())` runs `expensive()` on every render and keeps only the first result. For storage reads, JSON parsing or large objects, pass a function: `useState(() => expensive())`, or `useState(getDefaults)`.

7. Don't build an `Intl` formatter per call where it runs often: in render, in shared helpers, per list row or per animation frame. `toLocaleString(locale, options)` and `toLocaleDateString(locale, options)` build one each call. Use the cached formatters in `common/util/intl`: `numberFormat(locale, options).format(n)` and `dateTimeFormat(locale, options).format(date)` give the same output for valid numbers and dates. Date formatters cache explicit timezones. For browser-local output on animation frames, resolve the local timezone once per render and pass it explicitly. `toLocaleString()` with no arguments is cached by the engine and fine.

8. A render body only computes. Calls that do work, such as `editor.setOptions(...)` (which also updates the editor's view), go in an effect.

9. When you make an async function return immediately (`if (!ids.length) return []`), check the hooks that call it. Network time may have been slowing a loop down enough to hide it.

10. To check a page, record a Chrome Performance trace of it sitting idle: the main thread should be idle too. React DevTools' "Highlight updates when components render" shows a looping component flashing. The smoke test's "the create page sits idle" step measures this for /create.

11. A `setState` updater function only computes the next value from the previous one. Don't call another setter, write storage or call an API inside it: React may run it twice (Strict Mode does) or later than you expect. Call the setters one after another instead.

    ```ts
    setNotifications((old) => {
      setLatestTime(Math.max(...)) // a side effect inside an updater
      return [n, ...old]
    })
    setNotifications((old) => [n, ...old])
    setLatestTime((prev) => Math.max(prev ?? 0, n.createdTime))
    ```

12. State from `usePersistentInMemoryState`, `usePersistentLocalState` and the hooks built on them (`useAPIGetter`, the bet and contract hooks) is shared with later mounts by reference. Never change it in place (`.sort()`, `.push()`, assigning a property): copy first (`sortBy`, `[...list].sort()`, `{ ...obj }`).

13. Remove a key `usePersistentLocalState` uses with `removePersistentLocalState(key)`, and clear storage with `clearPersistentLocalState()`, not `localStorage.removeItem` or `clear()`: a value still waiting to be written would come back.

### Misc coding tips

Web is on Tailwind 4 (`web/styles/globals.css` keeps `tailwind.config.js` through `@config`). A class Tailwind doesn't generate passes typecheck, lint and the build, so `web/.eslintrc.tailwind.js` flags the kinds that have reached this code: Tailwind 3 classes v4 removed (`ring-opacity-5`, `flex-shrink-0`; use `ring-ink-1000/5`, `shrink-0`) and `aria-*:` variants Tailwind doesn't have (define them with `@custom-variant`, as `aria-invalid` is).

We have many useful hooks that should be reused rather than rewriting them again. For example, to get a market's bets, kept live, you should use

```ts
import { useContractBets } from 'client-common/hooks/use-bets'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { api } from 'web/lib/api/api'

...

// The hook keys its effect on the options' JSON, so a literal is fine here.
const bets = useContractBets(contract.id, {}, useIsPageVisible, (params) => api('bets', params))
```

---

We prefer using lodash functions instead of reimplementing them with for loops:

```ts
import { keyBy, uniq } from 'lodash'

const betsByUserId = keyBy(bets, 'userId')
const betIds = uniq(bets, (b) => b.id)
```

---

If you don't provide the type, it will default to unknown, and cause a type error

```ts
try {
  await getUserDataDump(identifier)
}
} catch (error) {
  console.error('Error:', error.message) // Type error accessing ".message" since error is unknown type.
}
```

You can fix it by either adding a type annotation, or checking if a field is in the object (`'message' in error`) or by using instanceof:

```ts
try {
  await getUserDataDump(identifier)
} catch (error) {
  console.error('Error:', error instanceof Error ? error.message : String(error))
}
```
