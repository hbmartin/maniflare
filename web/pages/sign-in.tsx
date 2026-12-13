import { useRouter } from 'next/router'
import { FormEvent, useEffect, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { onboardingPath, safeNext, SIGN_IN_PATH } from 'common/auth/auth-pages'
import {
  readInvitationSignInLink,
  readSignInLink,
  type InvitationSignInLink,
  type SignInLink,
} from 'common/auth/sign-in-link'
import { AuthCard, errorMessage } from 'web/components/auth/auth-card'
import {
  SIGN_IN_CODE_LENGTH,
  SignInCodeInput,
} from 'web/components/auth/sign-in-code-input'
import { SignInEmailInput } from 'web/components/auth/sign-in-email-input'
import { SignInSubmitButton } from 'web/components/auth/sign-in-submit-button'
import { useSignInConfetti } from 'web/components/auth/use-sign-in-confetti'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { signInPageProps, type SignInPageProps } from 'web/lib/api/server-api'
import {
  destinationForLink,
  finishSignIn,
  forgetCachedUser,
  InvitationLinkRejected,
  leaveSignIn,
  sendSignInCode,
  sessionForLink,
  SignInAccountDenied,
  SignInCodeRejected,
  SignInConfirmationRequired,
  signedInDestination,
  signInWithCode,
  signInWithInvitation,
} from 'web/lib/auth/client'
import { takeSignInFragment } from 'web/lib/auth/sign-in-fragment'
import { takeMatchingSignInRequest } from 'web/lib/auth/sign-in-request'

// Members sign in with a one-time code sent to their email, by typing it
// or with the email's link, which brings it here in the fragment. Only an
// invited email or a member's gets one, and the page doesn't say which
// emails do.

type EmailLink =
  | (SignInLink & { kind: 'code' })
  | (InvitationSignInLink & { kind: 'invitation'; next: '/' })

type PendingLink = { link: EmailLink; requestedHere: boolean }

const LINK_FAILED =
  "That sign-in link didn't work. It may have been used already or expired. Email yourself a new code."

export const getServerSideProps = signInPageProps

export default function SignInPage(props: SignInPageProps) {
  const { continueTo, session } = props
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [linkNext, setLinkNext] = useState<string>()
  const [confirmation, setConfirmation] = useState<EmailLink>()
  const [retryLink, setRetryLink] = useState<PendingLink>()
  const [checkingLink, setCheckingLink] = useState(false)
  const [linkEmail, setLinkEmail] = useState<string>()
  const [signedInNext, setSignedInNext] = useState<string>()
  // Signed in already, and on the way on unless a sign-in link turns up.
  const [goingOn, setGoingOn] = useState(continueTo !== null)
  const inFlight = useRef(false)
  const sessionCheck = useRef<AbortController | undefined>(undefined)
  const signedIn = useRef(false)
  const receivedLink = useRef(false)
  const queuedLink = useRef<EmailLink | undefined>(undefined)
  const [playConfetti, confetti] = useSignInConfetti()
  const next = linkNext ?? safeNext(router.query.next)

  const continueAfterSignIn = async (destination: string) => {
    signedIn.current = true
    setSignedInNext(destination)
    await finishSignIn(destination)
  }

  // `celebrate` plays confetti for a code sent or submitted, once it goes
  // ahead: the browser has passed the form, and nothing else is running.
  const run = async (step: () => Promise<void>, celebrate = false) => {
    if (inFlight.current) return
    inFlight.current = true
    if (celebrate) playConfetti()
    sessionCheck.current?.abort()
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

  const returnToEmail = (link: EmailLink, message?: string) => {
    setEmail(link.email)
    setCode('')
    setCodeSent(false)
    setError(message)
  }

  const redeemLink = async (link: EmailLink, automatic = false) => {
    setConfirmation(undefined)
    setLinkEmail(link.email)
    try {
      if (link.kind === 'invitation')
        await signInWithInvitation(link.email, link.token, automatic)
      else await signInWithCode(link.email, link.code, automatic)
    } catch (err) {
      if (
        err instanceof SignInCodeRejected ||
        err instanceof SignInAccountDenied ||
        err instanceof InvitationLinkRejected
      ) {
        returnToEmail(
          link,
          err instanceof SignInCodeRejected ? LINK_FAILED : err.message
        )
      } else {
        // The server can also ask for confirmation if the session changed.
        // Temporary failures may leave the code usable for a retry.
        setConfirmation(link)
        if (!(err instanceof SignInConfirmationRequired))
          setError(errorMessage(err))
      }
      return
    } finally {
      setLinkEmail(undefined)
    }
    if (link.kind === 'invitation') {
      signedIn.current = true
      setGoingOn(true)
      leaveSignIn(onboardingPath())
    } else await continueAfterSignIn(link.next)
  }

  const followLink = async (
    pending: PendingLink,
    initiallySignedOut = false
  ) => {
    const { link, requestedHere } = pending
    const isCurrentLink = () =>
      !queuedLink.current && window.location.pathname === SIGN_IN_PATH

    setConfirmation(undefined)
    setRetryLink(undefined)
    setCheckingLink(!initiallySignedOut)
    let destination: Awaited<ReturnType<typeof destinationForLink>>
    try {
      const current = initiallySignedOut
        ? ({ kind: 'none' } as const)
        : await sessionForLink(link.email)
      if (!isCurrentLink()) return
      destination =
        current.kind === 'same-account'
          ? await destinationForLink(link.email, current.userId, link.next)
          : current
    } catch (error) {
      if (!isCurrentLink()) return
      setRetryLink(pending)
      throw error
    } finally {
      setCheckingLink(false)
    }
    if (!isCurrentLink()) return

    if (destination.kind === 'ready') {
      signedIn.current = true
      setGoingOn(true)
      leaveSignIn(destination.path)
    } else if (destination.kind === 'denied') {
      returnToEmail(link, destination.message)
    } else if (destination.kind === 'none' && requestedHere) {
      await redeemLink(link, true)
    } else {
      // Asks first, for every invitation link too: a mail scanner that opens
      // links would otherwise use it up and keep a session for the invitee,
      // and a forwarded link would sign in whoever opened it.
      setConfirmation(link)
    }
  }

  const openLink = useEvent((link: EmailLink, fromDocument = false): void => {
    receivedLink.current = true
    sessionCheck.current?.abort()
    if (signedIn.current) return
    setGoingOn(false)
    if (inFlight.current) {
      queuedLink.current = link
      return
    }
    setLinkNext(link.next)
    const pending = {
      link,
      requestedHere: link.kind === 'code' && takeMatchingSignInRequest(link),
    }
    void run(() => followLink(pending, fromDocument && session === 'none'))
  })

  // No session: the profile cached for whoever was signed in here last
  // (their email, blocks and settings among it) goes too.
  useEffect(() => {
    if (session === 'none') forgetCachedUser()
  }, [session])

  useEffect(() => {
    const readFragment = () => {
      const captured = takeSignInFragment()
      if (!captured) return
      const invitation = readInvitationSignInLink(captured.fragment)
      const codeLink = readSignInLink(captured.fragment)
      if (invitation)
        openLink(
          { ...invitation, kind: 'invitation', next: '/' },
          captured.fromDocument
        )
      else if (codeLink)
        openLink({ ...codeLink, kind: 'code' }, captured.fromDocument)
      else if (continueTo === null && !receivedLink.current)
        setError(LINK_FAILED)
    }

    readFragment()
    window.addEventListener('hashchange', readFragment)
    router.events.on('hashChangeComplete', readFragment)
    // Signed in already (back to this page, or a bookmark of it), and no
    // link to sign in with afresh: straight on, to onboarding for an invitee.
    if (!receivedLink.current && continueTo !== null) leaveSignIn(continueTo)
    return () => {
      window.removeEventListener('hashchange', readFragment)
      router.events.off('hashChangeComplete', readFragment)
    }
  }, [openLink, router.events, continueTo])

  // An email link can finish signing in in another tab of this browser.
  useEffect(() => {
    if (continueTo !== null) return

    const canContinue = () =>
      !document.hidden &&
      window.location.pathname === SIGN_IN_PATH &&
      !receivedLink.current &&
      !inFlight.current &&
      !signedIn.current

    const refreshSession = async () => {
      if (!canContinue() || sessionCheck.current) return
      const check = new AbortController()
      sessionCheck.current = check
      const { search } = window.location
      const destinations = new URLSearchParams(search).getAll('next')
      try {
        const destination = await signedInDestination(
          destinations.length === 1 ? destinations[0] : undefined,
          check.signal
        )
        if (
          !check.signal.aborted &&
          canContinue() &&
          search === location.search
        ) {
          signedIn.current = true
          setGoingOn(true)
          leaveSignIn(destination)
        }
      } catch {
        // Without a confirmed session, the visitor can still use the form.
      } finally {
        if (sessionCheck.current === check) sessionCheck.current = undefined
      }
    }

    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void refreshSession()
    }

    window.addEventListener('focus', refreshSession)
    window.addEventListener('pageshow', restore)
    document.addEventListener('visibilitychange', refreshSession)
    return () => {
      sessionCheck.current?.abort()
      sessionCheck.current = undefined
      window.removeEventListener('focus', refreshSession)
      window.removeEventListener('pageshow', restore)
      document.removeEventListener('visibilitychange', refreshSession)
    }
  }, [continueTo])

  const sendCode = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      await sendSignInCode(email.trim(), next)
      setCodeSent(true)
    }, true)
  }

  const submitCode = (value: string) => {
    if (value.length !== SIGN_IN_CODE_LENGTH || !/^\d+$/.test(value)) return
    void run(async () => {
      await signInWithCode(email.trim(), value)
      await continueAfterSignIn(next)
    }, true)
  }

  const changeCode = (value: string) => {
    if (inFlight.current || value === code) return
    setCode(value)
    setError(undefined)
    submitCode(value)
  }

  return (
    <AuthCard title="Sign in">
      {goingOn ? (
        <p className="text-ink-700 text-sm" role="status">
          You&apos;re signed in. Taking you on…
        </p>
      ) : signedInNext !== undefined || retryLink ? (
        <Button
          size="lg"
          loading={busy}
          onClick={() => {
            if (retryLink) void run(() => followLink(retryLink))
            else if (signedInNext !== undefined)
              void run(() => continueAfterSignIn(signedInNext))
          }}
        >
          Continue
        </Button>
      ) : checkingLink ? (
        <p className="text-ink-700 text-sm" role="status">
          Checking your session…
        </p>
      ) : linkEmail ? (
        <p className="text-ink-700 text-sm" role="status">
          Signing you in as {linkEmail}…
        </p>
      ) : confirmation ? (
        <Col className="gap-4">
          <Button size="lg" onClick={() => run(() => redeemLink(confirmation))}>
            Sign in as {confirmation.email}
          </Button>
          <button
            type="button"
            className="text-primary-600 text-sm hover:underline"
            onClick={() => {
              setConfirmation(undefined)
              returnToEmail(confirmation)
              if (confirmation.kind === 'code') setCodeSent(true)
            }}
          >
            {confirmation.kind === 'invitation'
              ? 'Use a sign-in code instead'
              : 'Enter the code instead'}
          </button>
        </Col>
      ) : !codeSent ? (
        <form onSubmit={sendCode}>
          <Col className="gap-4">
            <SignInEmailInput value={email} onChange={setEmail} />
            <SignInSubmitButton loading={busy} disabled={!email}>
              Email me a code
            </SignInSubmitButton>
          </Col>
        </form>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submitCode(code)
          }}
        >
          <Col className="gap-4">
            <p className="text-ink-700 text-sm">
              If {email.trim()} has an invitation or an account, a sign-in code
              is on its way. It works for 10 minutes.
            </p>
            <SignInCodeInput
              value={code}
              onChange={changeCode}
              readOnly={busy}
            />
            <SignInSubmitButton
              loading={busy}
              disabled={code.length !== SIGN_IN_CODE_LENGTH}
            >
              Sign in
            </SignInSubmitButton>
            <button
              type="button"
              disabled={busy}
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
      {confetti}
    </AuthCard>
  )
}
