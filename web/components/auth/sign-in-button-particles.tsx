import type { Container, Engine, ISourceOptions } from '@tsparticles/engine'
import { useEffect, useRef } from 'react'

import styles from './sign-in-controls.module.css'

// The hover effect from Animata AI Button. See sign-in-controls.LICENSE.md.
export function SignInButtonParticles() {
  const host = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const element = host.current
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference)')
    if (!element || !motion.matches) return

    let stopped = false
    let particles: Container | undefined
    const stop = () => {
      stopped = true
      particles?.destroy()
      particles = undefined
    }
    const start = async () => {
      const engine = await loadEngine()
      if (stopped) return
      particles = await engine.load({ element, options })
      if (stopped) stop()
    }

    // The button still works if its decorative chunk fails to load.
    void start().catch(stop)
    motion.addEventListener('change', stop)
    return () => {
      motion.removeEventListener('change', stop)
      stop()
    }
  }, [])

  return <span ref={host} className={styles.particles} aria-hidden="true" />
}

let enginePromise: Promise<Engine> | undefined

function loadEngine() {
  enginePromise ??= Promise.all([
    import('@tsparticles/engine'),
    import('tsparticles'),
  ])
    .then(async ([{ tsParticles }, { loadFull }]) => {
      await loadFull(tsParticles)
      return tsParticles
    })
    .catch((error: unknown) => {
      enginePromise = undefined
      throw error
    })
  return enginePromise
}

const center = { x: 50, y: 50 }
const options: ISourceOptions = {
  fullScreen: { enable: false },
  fpsLimit: 60,
  particles: {
    number: { value: 20, density: { enable: false } },
    paint: {
      fill: {
        enable: true,
        color: {
          value: [
            '#7c3aed',
            '#bae6fd',
            '#a78bfa',
            '#93c5fd',
            '#0284c7',
            '#38bdf8',
          ],
        },
      },
    },
    shape: { type: 'star', options: { star: { sides: 4 } } },
    opacity: { value: 0.8 },
    size: { value: { min: 1, max: 4 } },
    rotate: {
      value: { min: 0, max: 360 },
      direction: 'clockwise',
      animation: { enable: true, speed: 10 },
    },
    move: { enable: true, center },
  },
  absorbers: [
    { opacity: 0, size: { value: 1, limit: { radius: 5 } }, position: center },
  ],
  emitters: [
    {
      fill: true,
      rate: { quantity: 5, delay: 0.5 },
      size: { width: 100, height: 100 },
      position: center,
    },
  ],
}
