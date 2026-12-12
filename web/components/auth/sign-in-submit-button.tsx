import { Sparkle } from 'lucide-react'
import { useContext, useEffect, useState } from 'react'

import { SignInConfettiContext } from './auth-card'
import { SignInButtonParticles } from './sign-in-button-particles'
import styles from './sign-in-controls.module.css'

// Adapted from Animata AI Button. See sign-in-controls.LICENSE.md.
export function SignInSubmitButton(props: {
  children: string
  disabled: boolean
  loading: boolean
}) {
  const { children, disabled, loading } = props
  const [hovering, setHovering] = useState(false)
  const playConfetti = useContext(SignInConfettiContext)
  const inactive = disabled || loading

  // Some browsers (Safari) send no pointerleave to a disabled button, so a
  // pointer that left while it was busy would bring the sparkles back.
  useEffect(() => {
    if (inactive) setHovering(false)
  }, [inactive])

  return (
    <button
      type="submit"
      className={styles.submitButton}
      disabled={inactive}
      aria-busy={loading}
      onClick={playConfetti}
      onPointerEnter={(event) => setHovering(event.pointerType === 'mouse')}
      onPointerLeave={() => setHovering(false)}
    >
      <span className={styles.submitFace} data-slot="sign-in-submit-face">
        {loading ? (
          <span className={styles.submitSpinner} aria-hidden="true" />
        ) : (
          <span className={styles.sparkles} aria-hidden="true">
            <Sparkle />
            <Sparkle />
            <Sparkle />
            <Sparkle />
          </span>
        )}
        <span>{children}</span>
      </span>
      {hovering && !inactive && <SignInButtonParticles />}
    </button>
  )
}
