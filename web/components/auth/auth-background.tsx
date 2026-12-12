import { memo, useEffect, useState } from 'react'

import { useInstance } from 'web/lib/instance'

import styles from './auth-background.module.css'

const DEFAULT_GLOW_COLOR = '#6366f1'
const DRIFT_DURATION_MS = 4000

type GhostFibers = typeof import('./ghost-fibers/ghost-fibers').default

type Scene = {
  Renderer: GhostFibers
  lightMode: boolean
  lineColor: string
  paused: boolean
}

export const AuthBackground = memo(function AuthBackground() {
  const { accentColor } = useInstance()
  const [scene, setScene] = useState<Scene>()

  useEffect(() => {
    const root = document.documentElement
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let active = true
    let Renderer: GhostFibers | undefined
    let driftTimer: number | undefined
    let settled = false

    const sync = () => {
      if (!Renderer) return
      if (!motion.matches && driftTimer === undefined) {
        driftTimer = window.setTimeout(() => {
          settled = true
          sync()
        }, DRIFT_DURATION_MS)
      }
      const lineShade = getComputedStyle(root)
        .getPropertyValue('--color-primary-700')
        .trim()
      setScene({
        Renderer,
        lightMode: !root.classList.contains('dark'),
        lineColor: lineShade ? `rgb(${lineShade})` : '',
        paused: settled || motion.matches,
      })
    }

    // Follow the effective theme, including the saved setting applied in _document.
    const theme = new MutationObserver(sync)
    theme.observe(root, { attributeFilter: ['class'] })
    motion.addEventListener('change', sync)

    void import('./ghost-fibers/ghost-fibers')
      .then(({ default: GhostFibers }) => {
        if (!active) return
        Renderer = GhostFibers
        sync()
      })
      .catch(() => {
        // The CSS background is already visible if the renderer fails to load.
      })

    return () => {
      active = false
      window.clearTimeout(driftTimer)
      theme.disconnect()
      motion.removeEventListener('change', sync)
    }
  }, [accentColor])

  return (
    <div
      className={styles.background}
      aria-hidden="true"
      data-testid="auth-background"
    >
      {scene && (
        <scene.Renderer
          glowColor={accentColor ?? DEFAULT_GLOW_COLOR}
          lineColor={scene.lineColor}
          lightMode={scene.lightMode}
          paused={scene.paused}
          speed={0.35}
          flow={0.24}
          grain={0.02}
          threads={48}
          density={0.7}
          dpr={1}
          mouseInteraction={false}
          pulseOnClick={false}
          intro={false}
        />
      )}
    </div>
  )
})
