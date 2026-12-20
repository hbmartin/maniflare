import { type ReactNode, useMemo, useState } from 'react'

import type { BinaryContract, Contract } from 'common/contract'
import { TakeOtherSideContext } from 'web/components/club-style/take-other-side'
import { LazyBetDialog, preloadBetDialogProps } from './lazy-bet-dialog'

/**
 * Lets the trades list under a yes/no market open its bet dialog the other
 * way (Take the other side). Other kinds of market provide nothing.
 */
export function TakeOtherSideProvider(props: { contract: Contract; children: ReactNode }) {
  const { contract, children } = props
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
        <LazyBetDialog
          contract={contract as BinaryContract}
          open
          setOpen={(open) => {
            if (!open) setOutcome(undefined)
          }}
          trackingLocation="take the other side"
          initialOutcome={outcome}
        />
      )}
    </TakeOtherSideContext.Provider>
  )
}
