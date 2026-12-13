import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The Worker runs with EMAIL_DELIVERY=log: sign-in codes and
// invitations are logged as JSON lines in .wrangler/e2e/dev.log.

const mode = process.env.E2E_BROWSER === 'webkit' ? 'e2e-webkit' : 'e2e'
const LOG = join(__dirname, '../.wrangler', mode, 'dev.log')

type Logged = {
  message?: string
  email?: string
  code?: string
  url?: string
  signInUrl?: string
}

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

const signInCodes = (email: string) =>
  logged().filter((l) => l.message === 'sign-in code' && l.email === email && l.code)

const invitationEmails = (email: string) =>
  logged().filter((l) => l.message === 'invitation' && l.email === email && l.signInUrl)

async function nextSent(emails: (email: string) => Logged[], email: string, seen: number) {
  const deadline = Date.now() + 15_000
  for (;;) {
    const sent = emails(email)
    if (sent.length > seen) return sent[seen]
    if (Date.now() > deadline) throw new Error(`No new sign-in email for ${email}`)
    await new Promise((r) => setTimeout(r, 200))
  }
}

/** The code of the next sign-in email to `email`. */
export const nextCode = async (email: string, seen: number) =>
  (await nextSent(signInCodes, email, seen)).code!

/** The link in the next sign-in email to `email`. */
export const nextLink = async (email: string, seen: number) =>
  (await nextSent(signInCodes, email, seen)).url!

export const codesSentTo = (email: string) => signInCodes(email).length

export const invitationsSentTo = (email: string) => invitationEmails(email).length

/** The sign-in link in the next invitation sent to `email`. */
export const nextInvitationLink = async (email: string, seen: number) =>
  (await nextSent(invitationEmails, email, seen)).signInUrl!
