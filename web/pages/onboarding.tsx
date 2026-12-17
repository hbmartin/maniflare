import { useRouter } from 'next/router'
import { FormEvent, useState } from 'react'

import { AuthCard, errorMessage } from 'web/components/auth/auth-card'
import { SignInSubmitButton } from 'web/components/auth/sign-in-submit-button'
import { useSignInConfetti } from 'web/components/auth/use-sign-in-confetti'
import { Col } from 'web/components/layout/col'
import { TextField } from 'web/components/widgets/text-field'
import { api } from 'web/lib/api/api'
import { onboardingPageProps } from 'web/lib/api/server-api'
import { finishOnboarding, signOut } from 'web/lib/auth/client'

// An invitee's first sign-in: they pick a username, which makes them a
// Member and grants the mana their Invitation set aside. The welcome page
// comes next, once (decision Q29).

// A member who already has a username goes straight on.
export const getServerSideProps = onboardingPageProps

export default function OnboardingPage() {
  const router = useRouter()
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  // Joining and signing out each end by leaving the page, so only one runs.
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState<string>()
  const [submitted, setSubmitted] = useState(false)
  const [playConfetti, confetti] = useSignInConfetti()
  const trimmedUsername = username.trim()
  const usernameProblem = /^[A-Za-z0-9_]{1,25}$/.test(trimmedUsername)
    ? undefined
    : 'A username has only letters, numbers and underscores, 25 at most.'

  const join = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    if (busy || signingOut || usernameProblem) return
    playConfetti()
    setUsername(trimmedUsername)
    setBusy(true)
    setError(undefined)
    try {
      const { user } = await api('createuser', { username: trimmedUsername })
      finishOnboarding(router.query.next, !!user.shouldShowWelcome)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <AuthCard title="Pick a username">
      <form onSubmit={join}>
        <Col className="gap-4">
          <TextField
            label="Username"
            required
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the form's one field
            autoFocus
            autoComplete="username"
            value={username}
            onChange={setUsername}
            onBlur={() => setUsername(trimmedUsername)}
            helper="Use 1 to 25 letters, numbers or underscores. Your username is in your profile's link."
            error={trimmedUsername ? usernameProblem : undefined}
            submitted={submitted}
          />
          <p className="text-ink-700 text-sm wrap-anywhere">
            {trimmedUsername ? `Members will see @${trimmedUsername} on your bets. ` : ''}
            You’ll bet with mana (Ṁ), the club’s play money.
          </p>
          <SignInSubmitButton loading={busy} disabled={!trimmedUsername || signingOut}>
            Join
          </SignInSubmitButton>
          <button
            type="button"
            disabled={busy || signingOut}
            className="text-ink-500 text-sm hover:underline"
            onClick={() => {
              setSigningOut(true)
              void signOut()
            }}
          >
            Sign out
          </button>
        </Col>
      </form>
      {error && (
        <p className="text-error text-sm" role="alert">
          {error}
        </p>
      )}
      {confetti}
    </AuthCard>
  )
}
