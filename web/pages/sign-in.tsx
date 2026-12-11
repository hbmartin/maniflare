import { useRouter } from 'next/router'
import { FormEvent, useEffect, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { APIError } from 'common/api/utils'
import {
  readSignInLink,
  safeNext,
  type SignInLink,
} from 'common/auth/sign-in-link'
import { AuthCard, errorMessage } from 'web/components/auth/auth-card'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Input } from 'web/components/widgets/input'
import { api } from 'web/lib/api/api'
import {
  sendSignInCode,
  SignInConfirmationRequired,
  signInWithCode,
} from 'web/lib/auth/client'
import { takeSignInFragment } from 'web/lib/auth/sign-in-fragment'
import { takeMatchingSignInRequest } from 'web/lib/auth/sign-in-request'

// Members sign in with a one-time code sent to their email, by typing it
// or with the email's link, which brings it here in the fragment. Only an
// invited email or a member's gets one, and the page doesn't say which
// emails do.

const LINK_FAILED =
  "That sign-in link didn't work. It may have been used already or expired. Email yourself a new code."

export default function SignInPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [linkNext, setLinkNext] = useState<string>()
  const [confirmation, setConfirmation] = useState<SignInLink>()
  const [linkEmail, setLinkEmail] = useState<string>()
  const [signedInNext, setSignedInNext] = useState<string>()
  const inFlight = useRef(false)
  const signedIn = useRef(false)
  const receivedLink = useRef(false)
  const queuedLink = useRef<SignInLink | undefined>(undefined)
  const next = linkNext ?? safeNext(router.query.next)

  const continueAfterSignIn = async (destination: string) => {
    signedIn.current = true
    setSignedInNext(destination)
    window.location.href = (await needsOnboarding())
      ? onboardingUrl(destination)
      : destination
  }

  const run = async (step: () => Promise<void>) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(undefined)
    try {
      await step()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      inFlight.current = false
      setBusy(false)
      const queued = queuedLink.current
      queuedLink.current = undefined
      if (queued && !signedIn.current) openLink(queued)
    }
  }

  const redeemLink = (link: SignInLink, automatic = false) =>
    run(async () => {
      setConfirmation(undefined)
      setLinkEmail(link.email)
      try {
        await signInWithCode(link.email, link.code, automatic)
      } catch (err) {
        if (automatic && err instanceof SignInConfirmationRequired) {
          setConfirmation(link)
        } else {
          setEmail(link.email)
          setCode('')
          setCodeSent(false)
          setError(LINK_FAILED)
        }
        return
      } finally {
        setLinkEmail(undefined)
      }
      await continueAfterSignIn(link.next)
    })

  const openLink = useEvent((link: SignInLink): void => {
    receivedLink.current = true
    if (signedIn.current) return
    if (inFlight.current) {
      queuedLink.current = link
      return
    }
    setLinkNext(link.next)
    setError(undefined)
    if (takeMatchingSignInRequest(link)) void redeemLink(link, true)
    else setConfirmation(link)
  })

  useEffect(() => {
    let active = true
    const readFragment = () => {
      const fragment = takeSignInFragment()
      if (!fragment) return
      receivedLink.current = true
      const link = readSignInLink(fragment)
      if (link) openLink(link)
    }

    readFragment()
    window.addEventListener('hashchange', readFragment)
    router.events.on('hashChangeComplete', readFragment)
    if (!receivedLink.current) {
      // Preserve the usual redirect for a pending invitee visiting directly.
      void needsOnboarding()
        .then((onboarding) => {
          if (
            active &&
            onboarding &&
            !receivedLink.current &&
            !inFlight.current
          ) {
            const values = new URLSearchParams(location.search).getAll('next')
            location.href = onboardingUrl(
              safeNext(values.length === 1 && values[0])
            )
          }
        })
        .catch(() => {
          // A signed-out visitor can use the sign-in form.
        })
    }
    return () => {
      active = false
      window.removeEventListener('hashchange', readFragment)
      router.events.off('hashChangeComplete', readFragment)
    }
  }, [openLink, router.events])

  const sendCode = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      await sendSignInCode(email.trim(), next)
      setCodeSent(true)
    })
  }

  const signIn = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      await signInWithCode(email.trim(), code.trim())
      await continueAfterSignIn(next)
    })
  }

  return (
    <AuthCard title="Sign in">
      {signedInNext !== undefined ? (
        <Button
          size="lg"
          loading={busy}
          onClick={() => run(() => continueAfterSignIn(signedInNext))}
        >
          Continue
        </Button>
      ) : linkEmail ? (
        <p className="text-ink-700 text-sm" role="status">
          Signing you in as {linkEmail}…
        </p>
      ) : confirmation ? (
        <Col className="gap-4">
          <Button size="lg" onClick={() => redeemLink(confirmation)}>
            Sign in as {confirmation.email}
          </Button>
          <button
            type="button"
            className="text-primary-600 text-sm hover:underline"
            onClick={() => {
              setEmail(confirmation.email)
              setCode('')
              setCodeSent(true)
              setConfirmation(undefined)
            }}
          >
            Enter the code instead
          </button>
        </Col>
      ) : !codeSent ? (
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
      {error && (
        <p className="text-scarlet-600 text-sm" role="alert">
          {error}
        </p>
      )}
    </AuthCard>
  )
}

const onboardingUrl = (next: string) =>
  next === '/' ? '/onboarding' : `/onboarding?next=${encodeURIComponent(next)}`

/** Whether the signed-in email is an invitee's, with no account yet. */
async function needsOnboarding() {
  try {
    await api('me', {})
    return false
  } catch (error) {
    if (
      error instanceof APIError &&
      error.code === 403 &&
      (error.details as { onboarding?: boolean } | undefined)?.onboarding
    )
      return true
    throw error
  }
}
