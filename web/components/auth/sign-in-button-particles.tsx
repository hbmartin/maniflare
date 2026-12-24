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
      const engine = await loadSignInParticleEngine()
      if (stopped) return
      const options = particleOptions(sparkleColors(element))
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

// Only the plugins the sparkle uses, not tsparticles' full bundle: stars
// that turn as they move, from an emitter's square into an absorber at the
// centre. The basic bundle draws and moves them. The absorbers and emitters
// refuse to load without the interactivity plugin, and the square emitter
// shape needs the emitters. The sign-in browser test checks drawing and
// cleanup, and the loader test checks the individual registrations.
export function loadSignInParticleEngine() {
  enginePromise ??= Promise.all([
    import('@tsparticles/engine'),
    import('@tsparticles/basic'),
    import('@tsparticles/plugin-interactivity'),
    import('@tsparticles/shape-star'),
    import('@tsparticles/updater-rotate'),
    import('@tsparticles/plugin-absorbers'),
    import('@tsparticles/plugin-emitters'),
    import('@tsparticles/plugin-emitters-shape-square'),
  ])
    .then(
      async ([
        { tsParticles },
        { loadBasic },
        { loadInteractivityPlugin },
        { loadStarShape },
        { loadRotateUpdater },
        { loadAbsorbersPlugin },
        { loadEmittersPlugin },
        { loadEmittersShapeSquare },
      ]) => {
        await loadBasic(tsParticles)
        await loadInteractivityPlugin(tsParticles)
        await Promise.all([
          loadStarShape(tsParticles),
          loadRotateUpdater(tsParticles),
          loadAbsorbersPlugin(tsParticles),
          loadEmittersPlugin(tsParticles),
        ])
        await loadEmittersShapeSquare(tsParticles)
        return tsParticles
      }
    )
    .catch((error: unknown) => {
      enginePromise = undefined
      throw error
    })
  return enginePromise
}

// The button's gradient, from the instance's accent, with a lighter tint of
// each stop. Ink and marigold if the stops can't be read.
const GRADIENT_STOPS = [
  '--color-primary-solid-from',
  '--color-primary-solid-via',
  '--color-primary-solid-to',
]
const DEFAULT_COLORS = ['#231f19', '#ffd057', '#3a2e1c', '#ffe18c', '#5c3e14', '#ffefc2']

function sparkleColors(element: Element) {
  const style = getComputedStyle(element)
  const stops = GRADIENT_STOPS.map((name) =>
    style.getPropertyValue(name).trim().split(/\s+/).map(Number)
  ).filter((rgb) => rgb.length === 3 && rgb.every(Number.isFinite))
  if (stops.length === 0) return DEFAULT_COLORS
  return stops.flatMap((rgb) => [
    hex(rgb),
    hex(rgb.map((channel) => channel + (255 - channel) * 0.6)),
  ])
}

const hex = (rgb: number[]) =>
  '#' +
  rgb
    .map((channel) =>
      Math.round(Math.min(255, Math.max(0, channel)))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')

const center = { x: 50, y: 50 }
const particleOptions = (colors: string[]): ISourceOptions => ({
  fullScreen: { enable: false },
  fpsLimit: 60,
  particles: {
    number: { value: 20, density: { enable: false } },
    paint: {
      fill: {
        enable: true,
        color: { value: colors },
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
  absorbers: [{ opacity: 0, size: { value: 1, limit: { radius: 5 } }, position: center }],
  emitters: [
    {
      fill: true,
      rate: { quantity: 5, delay: 0.5 },
      size: { width: 100, height: 100 },
      position: center,
    },
  ],
})
