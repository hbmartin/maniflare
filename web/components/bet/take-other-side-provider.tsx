import { type ComponentType, type ReactNode, useMemo, useState } from 'react'

import type { BinaryContract, Contract } from 'common/contract'
import { TakeOtherSideContext } from 'web/components/club-style/take-other-side'
import { LazyBetDialog, preloadBetDialogProps } from './lazy-bet-dialog'

export type TakeOtherSideDialogProps = {
  contract: BinaryContract
  outcome: 'YES' | 'NO'
  close: () => void
}

/**
 * Lets the trades list under a yes/no market open its bet dialog the other
 * way (Take the other side). Other kinds of market provide nothing. A list
 * whose market may be old (a feed's) passes `dialog` to open it on the
 * market as it is now (FreshBetDialog).
 */
export function TakeOtherSideProvider(props: {
  contract: Contract
  dialog?: ComponentType<TakeOtherSideDialogProps>
  children: ReactNode
}) {
  const { contract, children } = props
  const Dialog = props.dialog ?? TakeOtherSideDialog
  const [outcome, setOutcome] = useState<'YES' | 'NO'>()
  const binary = contract.outcomeType === 'BINARY'
  const value = useMemo(
    () => (binary ? { open: setOutcome, preloadProps: preloadBetDialogProps } : undefined),
    [binary]
  )
  return (
    <TakeOtherSideContext.Provider value={value}>
      {children}
      {binary && outcome && (
        <Dialog
          contract={contract as BinaryContract}
          outcome={outcome}
          close={() => setOutcome(undefined)}
        />
      )}
    </TakeOtherSideContext.Provider>
  )
}

export function TakeOtherSideDialog(props: TakeOtherSideDialogProps) {
  const { contract, outcome, close } = props
  return (
    <LazyBetDialog
      contract={contract}
      open
      setOpen={(open) => {
        if (!open) close()
      }}
      trackingLocation="take the other side"
      initialOutcome={outcome}
    />
  )
}
