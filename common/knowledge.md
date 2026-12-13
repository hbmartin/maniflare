# Common Knowledge

## User Authentication and Permissions

### Checking Admin Status

A User's role is the `role` column of `users`: `'admin'`, `'mod'` or none. Check it, never a list of ids:

- In the API, the signed-in User's role comes with the request: `isAdmin(auth)` and `isAdminOrMod(auth)` from `shared/helpers/auth`, or `throwErrorIfNotAdmin(auth)` and `throwErrorIfNotMod(auth)`.
- In common, `isAdminOrMod(user)` from `common/user`.
- In web, the `useAdmin()` and `useAdminOrMod()` hooks from `web/hooks/use-admin`.

```typescript
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'

export const someAdminEndpoint: APIHandler<'some-admin-endpoint'> = async (
  props,
  auth
) => {
  throwErrorIfNotAdmin(auth)
  // ...
}
```

## Unit testing

We use Vitest to unit test some things, particularly market math.

Run tests via `pnpm run test`

Example:

```typescript
describe('addCpmmLiquidity', () => {
  it('should maintain probability after adding liquidity', () => {
    const pool = { YES: 150, NO: 50 }
    const p = 0.5
    const amount = 20

    const initialProb = getCpmmProbability(pool, p)
    const { newPool, newP } = addCpmmLiquidity(pool, p, amount)
    const newProb = getCpmmProbability(newPool, newP)

    expect(newProb).toBeCloseTo(initialProb, 5)
  })

  it('should not change if state if 0 liquidity is added', () => {
    const pool = { YES: 100, NO: 100 }
    const p = 0.5
    const amount = 0

    const { newPool, newP } = addCpmmLiquidity(pool, p, amount)

    expect(newPool.YES).toBeCloseTo(pool.YES, 5)
    expect(newPool.NO).toBeCloseTo(pool.NO, 5)
    expect(newP).toBeCloseTo(p, 5)
  })
})
```
