import {
  OTPInput,
  OTPInputContext,
  REGEXP_ONLY_DIGITS,
} from '@animate-ui/react/primitives/input-otp'
import { Fragment, useContext } from 'react'

import styles from './sign-in-controls.module.css'

const codeGroups = [
  [0, 1, 2],
  [3, 4, 5],
]
export const SIGN_IN_CODE_LENGTH = 6

export function SignInCodeInput(props: {
  value: string
  onChange: (value: string) => void
  readOnly?: boolean
}) {
  return (
    <div className="text-ink-700 flex flex-col gap-1 text-sm">
      <label htmlFor="sign-in-code">Code</label>
      <OTPInput
        id="sign-in-code"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        spellCheck={false}
        maxLength={SIGN_IN_CODE_LENGTH}
        minLength={SIGN_IN_CODE_LENGTH}
        pattern={REGEXP_ONLY_DIGITS}
        pasteTransformer={(value) =>
          value.trim().replace(/^(\d{3})-(\d{3})$/, '$1$2')
        }
        required
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the form's one field
        autoFocus
        containerClassName={styles.otp}
        {...props}
      >
        {codeGroups.map((group, groupIndex) => (
          <Fragment key={group[0]}>
            {groupIndex > 0 && (
              <span className={styles.otpSeparator} aria-hidden="true">
                -
              </span>
            )}
            <div className={styles.otpGroup} aria-hidden="true">
              {group.map((index) => (
                <CodeSlot key={index} index={index} />
              ))}
            </div>
          </Fragment>
        ))}
      </OTPInput>
    </div>
  )
}

function CodeSlot(props: { index: number }) {
  const { char, isActive } = useContext(OTPInputContext).slots[props.index]
  return (
    <div
      className={styles.otpSlot}
      data-slot="input-otp-slot"
      data-active={isActive || undefined}
    >
      {char}
    </div>
  )
}
