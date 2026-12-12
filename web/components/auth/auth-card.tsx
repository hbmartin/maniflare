import Head from 'next/head'
import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

import { AuthBackground } from 'web/components/auth/auth-background'
import { Col } from 'web/components/layout/col'
import { InstanceLogoImage } from 'web/components/nav/instance-logo-image'
import { FullscreenConfetti } from 'web/components/widgets/fullscreen-confetti'
import { useVisualViewport } from 'web/hooks/use-visual-viewport'
import { useInstance } from 'web/lib/instance'

import styles from './auth-card.module.css'

/** The sign-in and onboarding pages' frame with the instance's branding. */
export function AuthCard(props: { title: string; children: ReactNode }) {
  const { title, children } = props
  const { name } = useInstance()
  const formArea = useRef<HTMLDivElement>(null)
  const confettiId = useRef(0)
  const [confetti, setConfetti] = useState<{
    id: number
    width: number
    height: number
  }>()
  const viewport = useVisualViewport(true)
  const height = viewport?.height
  const offsetTop = viewport?.offsetTop

  const playConfetti = useCallback(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    setConfetti({
      id: ++confettiId.current,
      width: window.innerWidth,
      height: window.innerHeight,
    })
  }, [])

  useEffect(() => {
    const area = formArea.current
    const focused = document.activeElement
    if (!area || !focused || !area.contains(focused)) return

    // Reveal the focused control inside the form after Safari resizes or pans.
    const bounds = area.getBoundingClientRect()
    const control = focused.getBoundingClientRect()
    const top = control.top - bounds.top - 6
    const bottom = control.bottom - bounds.bottom + 6
    if (top < 0) area.scrollTop += top
    else if (bottom > 0) area.scrollTop += bottom
  }, [height, offsetTop])

  const viewportStyle = viewport && {
    '--auth-viewport-height': `${viewport.height}px`,
    top: viewport.offsetTop,
  }

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={`bg-canvas-50 ${styles.screen}`}
      style={viewportStyle as CSSProperties | undefined}
    >
      <Head>
        <title>{`${title} · ${name}`}</title>
      </Head>
      <AuthBackground />
      <header className={`text-primary-700 ${styles.brand}`}>
        <InstanceLogoImage className={styles.logo} />
        <span>{name}</span>
      </header>
      <div className={styles.formArea} ref={formArea}>
        <Col className="bg-canvas-0 gap-5 rounded-lg p-6 shadow-md">
          <h1 className="text-ink-900 text-xl font-medium">{title}</h1>
          <SignInConfettiContext.Provider value={playConfetti}>
            {children}
          </SignInConfettiContext.Provider>
        </Col>
      </div>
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
    </main>
  )
}

export const SignInConfettiContext = createContext<(() => void) | undefined>(
  undefined
)

export const errorMessage = (e: unknown) =>
  e instanceof Error && e.message ? e.message : 'Something went wrong'
