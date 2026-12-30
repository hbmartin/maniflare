import { useRef } from 'react'

import { useEarlyInput } from 'web/hooks/use-early-input'
import styles from './sign-in-controls.module.css'

// Adapted from GodUI Magic Input. See sign-in-controls.LICENSE.md.
export function SignInEmailInput(props: { value: string; onChange: (value: string) => void }) {
  const { value, onChange } = props
  const input = useRef<HTMLInputElement>(null)
  useEarlyInput(input, value, onChange)
  return (
    <div className="text-ink-700 flex flex-col gap-1 text-sm">
      <label htmlFor="sign-in-email">Email</label>
      <div className={styles.emailField}>
        <span className={styles.emailShadow} aria-hidden="true" />
        <span className={styles.emailEdge} aria-hidden="true" />
        <input
          ref={input}
          id="sign-in-email"
          className={styles.emailInput}
          type="email"
          name="email"
          autoComplete="email"
          required
          // eslint-disable-next-line jsx-a11y/no-autofocus -- the form's one field
          autoFocus
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </div>
  )
}
