import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The Worker runs with AUTH_EMAIL_DELIVERY=log: sign-in codes and
// invitations are logged as JSON lines in .wrangler/e2e/dev.log.

const LOG = join(__dirname, '../.wrangler/e2e/dev.log')

type Logged = { message?: string; email?: string; code?: string }

const logged = (): Logged[] =>
  readFileSync(LOG, 'utf8')
    .split('\n')
    .flatMap((line) => {
      const start = line.indexOf('{"')
      if (start < 0) return []
      try {
        return [JSON.parse(line.slice(start)) as Logged]
      } catch {
        return []
      }
    })

/** The newest sign-in code sent to `email` after `seen` earlier ones. */
export async function nextCode(email: string, seen: number) {
  const deadline = Date.now() + 15_000
  for (;;) {
    const codes = logged().filter(
      (l) => l.message === 'sign-in code' && l.email === email && l.code
    )
    if (codes.length > seen) return codes[codes.length - 1].code!
    if (Date.now() > deadline) throw new Error(`No sign-in code for ${email}`)
    await new Promise((r) => setTimeout(r, 200))
  }
}

export const codesSentTo = (email: string) =>
  logged().filter((l) => l.message === 'sign-in code' && l.email === email)
    .length
