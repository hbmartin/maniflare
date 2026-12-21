import {
  type ComponentType,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react'

import type { BinaryContract, Contract } from 'common/contract'
import { TakeOtherSideContext } from 'web/components/club-style/take-other-side'
import { preloadBetDialogProps } from './lazy-bet-dialog'
import type { TakeOtherSideDialogProps } from './take-other-side-provider'

// Apart from take-other-side-provider.tsx, so the market page, which has
// one market, doesn't carry a feed's.

type Ticket = { contract: BinaryContract; outcome: 'YES' | 'NO'; id: number }

const FeedTicketContext = createContext<
  ((contract: BinaryContract, outcome: 'YES' | 'NO') => void) | undefined
>(undefined)

/**
 * Take the other side across a feed of many markets' trades, each market's
 * in a TakeOtherSideFeedMarket: one ticket at a time, opened with `dialog`
 * (FreshBetDialog, for a feed's markets, which may be old). A newer click,
 * or closing the ticket, drops one still waiting to open, so a slow one
 * can't open over or after it. A ticket closes only itself: a bet dialog
 * closes a moment after the bet, by when a newer ticket may be open.
 */
export function TakeOtherSideFeed(props: {
  dialog: ComponentType<TakeOtherSideDialogProps>
  children: ReactNode
}) {
  const { dialog: Dialog, children } = props
  const [ticket, setTicket] = useState<Ticket>()
  // Never reused, so each ticket's dialog starts afresh.
  const opened = useRef(0)
  const open = useCallback(
    (contract: BinaryContract, outcome: 'YES' | 'NO') =>
      setTicket({ contract, outcome, id: ++opened.current }),
    []
  )
  return (
    <FeedTicketContext.Provider value={open}>
      {children}
      {ticket && (
        <Dialog
          key={ticket.id}
          contract={ticket.contract}
          outcome={ticket.outcome}
          close={() => setTicket((current) => (current === ticket ? undefined : current))}
        />
      )}
    </FeedTicketContext.Provider>
  )
}

/** One market's trades in a TakeOtherSideFeed. Other kinds of market provide nothing. */
export function TakeOtherSideFeedMarket(props: { contract: Contract; children: ReactNode }) {
  const { contract, children } = props
  const openTicket = useContext(FeedTicketContext)
  const binary = contract.outcomeType === 'BINARY'
  const value = useMemo(
    () =>
      binary && openTicket
        ? {
            open: (outcome: 'YES' | 'NO') => openTicket(contract as BinaryContract, outcome),
            preloadProps: preloadBetDialogProps,
          }
        : undefined,
    [binary, openTicket, contract]
  )
  return <TakeOtherSideContext.Provider value={value}>{children}</TakeOtherSideContext.Provider>
}
