import Head from 'next/head'
import {
  createContext,
  type ReactNode,
  useCallback,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

import { AuthBackground } from 'web/components/auth/auth-background'
import { Col } from 'web/components/layout/col'
import { InstanceLogoImage } from 'web/components/nav/instance-logo-image'
import { FullscreenConfetti } from 'web/components/widgets/fullscreen-confetti'
import { useInstance } from 'web/lib/instance'

/** The sign-in and onboarding pages' frame with the instance's branding. */
export function AuthCard(props: { title: string; children: ReactNode }) {
  const { title, children } = props
  const { name } = useInstance()
  const confettiId = useRef(0)
  const [confetti, setConfetti] = useState<{
    id: number
    width: number
    height: number
  }>()

  const playConfetti = useCallback(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    setConfetti({
      id: ++confettiId.current,
      width: window.innerWidth,
      height: window.innerHeight,
    })
  }, [])
  return (
    <Col className="bg-canvas-50 relative isolate min-h-screen items-center px-4 pb-8 pt-16">
      <Head>
        <title>{`${title} · ${name}`}</title>
      </Head>
      <AuthBackground />
      <Col className="relative z-10 w-full max-w-sm gap-6">
        <div className="text-primary-700 flex items-center justify-center gap-2 text-center text-3xl font-semibold">
          <InstanceLogoImage className="h-10 w-10" />
          <span>{name}</span>
        </div>
        <Col className="bg-canvas-0 gap-5 rounded-lg p-6 shadow-md">
          <h1 className="text-ink-900 text-xl font-medium">{title}</h1>
          <SignInConfettiContext.Provider value={playConfetti}>
            {children}
          </SignInConfettiContext.Provider>
        </Col>
      </Col>
      {confetti &&
        createPortal(
          <FullscreenConfetti
            key={confetti.id}
            width={confetti.width}
            height={confetti.height}
            numberOfPieces={120}
            tweenDuration={350}
            aria-hidden="true"
            data-testid="sign-in-confetti"
            style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
            onConfettiComplete={() =>
              setConfetti((current) =>
                current === confetti ? undefined : current
              )
            }
          />,
          document.body
        )}
    </Col>
  )
}

export const SignInConfettiContext = createContext<(() => void) | undefined>(
  undefined
)

export const errorMessage = (e: unknown) =>
  e instanceof Error && e.message ? e.message : 'Something went wrong'
