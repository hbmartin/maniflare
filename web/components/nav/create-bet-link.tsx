import clsx from 'clsx'
import Link from 'next/link'

import styles from 'web/components/auth/sign-in-controls.module.css'
import { NavIcon, playNavAnimation } from './nav-icons'

export function CreateBetLink() {
  return (
    <Link
      href="/create"
      className={clsx(
        styles.submitButton,
        'focus-visible:ring-primary-500 block w-full focus-visible:ring-2 focus-visible:ring-offset-2'
      )}
      onClick={playNavAnimation}
    >
      <span className={clsx(styles.submitFace, styles.createBetFace)}>
        <span className={styles.createBetSparkles}>
          <NavIcon name="plus-circled" className="h-5 w-5" />
        </span>
        Create a Bet
      </span>
    </Link>
  )
}
