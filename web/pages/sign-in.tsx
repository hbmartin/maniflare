import { useRouter } from 'next/router'
import { FormEvent, useState } from 'react'

import { AuthCard, errorMessage, safeNext } from 'web/components/auth/auth-card'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Input } from 'web/components/widgets/input'
import { APIError } from 'common/api/utils'
import { api } from 'web/lib/api/api'
import { sendSignInCode, signInWithCode } from 'web/lib/auth/client'

// Members sign in with a one-time code sent to their email. Only an invited
// email or a member's gets one, and the page doesn't say which emails do.

export default function SignInPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const run = async (e: FormEvent, step: () => Promise<void>) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await step()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const sendCode = (e: FormEvent) =>
    run(e, async () => {
      await sendSignInCode(email.trim())
      setCodeSent(true)
    })

  const signIn = (e: FormEvent) =>
    run(e, async () => {
      await signInWithCode(email.trim(), code.trim())
      const next = safeNext(router.query.next)
      // A full load, so the page renders for the signed-in User. An invitee
      // picks a username first, then goes on.
      window.location.href = (await needsOnboarding())
        ? `/onboarding?next=${encodeURIComponent(next)}`
        : next
    })

  return (
    <AuthCard title="Sign in">
      {!codeSent ? (
        <form onSubmit={sendCode}>
          <Col className="gap-4">
            <label className="text-ink-700 flex flex-col gap-1 text-sm">
              Email
              <Input
                className="w-full"
                type="email"
                // A name lets browsers remember the email and offer it again.
                name="email"
                autoComplete="email"
                required
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the form's one field
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <Button type="submit" size="lg" loading={busy} disabled={!email}>
              Email me a code
            </Button>
          </Col>
        </form>
      ) : (
        <form onSubmit={signIn}>
          <Col className="gap-4">
            <p className="text-ink-700 text-sm">
              If {email.trim()} has an invitation or an account, a sign-in code
              is on its way. It works for 10 minutes.
            </p>
            <label className="text-ink-700 flex flex-col gap-1 text-sm">
              Code
              <Input
                className="w-full"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the form's one field
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <Button type="submit" size="lg" loading={busy} disabled={!code}>
              Sign in
            </Button>
            <button
              type="button"
              className="text-primary-600 text-sm hover:underline"
              onClick={() => {
                setCodeSent(false)
                setCode('')
                setError(undefined)
              }}
            >
              Use another email
            </button>
          </Col>
        </form>
      )}
      {error && <p className="text-scarlet-600 text-sm">{error}</p>}
    </AuthCard>
  )
}

/** Whether the signed-in email is an invitee's, with no account yet. */
async function needsOnboarding() {
  try {
    await api('me', {})
    return false
  } catch (e) {
    return (
      e instanceof APIError &&
      e.code === 403 &&
      !!(e.details as { onboarding?: boolean } | undefined)?.onboarding
    )
  }
}
