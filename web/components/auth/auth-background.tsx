import { memo, useEffect, useRef, useState } from 'react'

import { useInstance } from 'web/lib/instance'

import styles from './auth-background.module.css'

const DEFAULT_GLOW_COLOR = '#ffbf2d'

type GhostFibers = typeof import('./ghost-fibers/ghost-fibers').default

type Scene = {
  Renderer: GhostFibers
  lightMode: boolean
  lineColor: string
  paused: boolean
  coarsePointer: boolean
}

export const AuthBackground = memo(function AuthBackground() {
  const { accentColor } = useInstance()
  const [scene, setScene] = useState<Scene>()
  const gestureSurface = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = document.documentElement
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const pointer = window.matchMedia('(pointer: coarse)')
    let active = true
    let Renderer: GhostFibers | undefined
    let requested = false
    const sync = () => {
      // The CSS background is complete on its own. Avoid compiling shaders
      // and painting a full frame for someone who starts with reduced motion.
      if (!Renderer) {
        if (requested || motion.matches) return
        requested = true
        void import('./ghost-fibers/ghost-fibers')
          .then(({ default: GhostFibers }) => {
            if (!active || motion.matches) {
              requested = false
              return
            }
            Renderer = GhostFibers
            sync()
          })
          .catch(() => {
            // The static background remains visible if the renderer fails.
          })
        return
      }
      const lineShade = getComputedStyle(root).getPropertyValue('--color-primary-700').trim()
      setScene({
        Renderer,
        lightMode: !root.classList.contains('dark'),
        lineColor: lineShade ? `rgb(${lineShade})` : '',
        paused: motion.matches,
        coarsePointer: pointer.matches,
      })
    }

    // Follow the effective theme, including the saved setting applied in _document.
    const theme = new MutationObserver(sync)
    theme.observe(root, { attributeFilter: ['class'] })
    motion.addEventListener('change', sync)
    pointer.addEventListener('change', sync)

    sync()

    return () => {
      active = false
      theme.disconnect()
      motion.removeEventListener('change', sync)
      pointer.removeEventListener('change', sync)
    }
  }, [accentColor])

  return (
    <div className={styles.gestureSurface} ref={gestureSurface}>
      <div className={styles.background} aria-hidden="true" data-testid="auth-background">
        {scene && (
          <scene.Renderer
            glowColor={accentColor ?? DEFAULT_GLOW_COLOR}
            lineColor={scene.lineColor}
            lightMode={scene.lightMode}
            paused={scene.paused}
            speed={0.35}
            flow={0.24}
            grain={0.02}
            threads={scene.coarsePointer ? 36 : 40}
            density={scene.coarsePointer ? 0.5 : 0.6}
            dpr={scene.coarsePointer ? 0.85 : 1}
            gestureSurface={gestureSurface}
            hoverEffect="part"
            mouseStrength={1.4}
            intro={false}
          />
        )}
      </div>
    </div>
  )
})
