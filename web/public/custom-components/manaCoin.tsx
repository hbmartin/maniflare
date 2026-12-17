import clsx from 'clsx'
import { ENV_CONFIG } from 'common/envs/constants'

/** The mana sign, Ṁ, in the text's own colour: never a coin picture. */
export function ManaCoin(props: { className?: string }) {
  const { className } = props
  return <span className={clsx('inline-block', className)}>{ENV_CONFIG.moneyMoniker}</span>
}
