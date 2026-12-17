import dynamic from 'next/dynamic'

import { LoadingContent } from '../widgets/loading-content'

// An answer row's bet ticket, loaded when a Member reaches for its Yes or No
// (hover, focus or touch), out of the market page's first load. Apart from
// lazy-bet-dialog.tsx, which imports the answer rows through the bet dialog.
const loadTradeTicket = () => import('./trade-ticket')

export const LazyTradeDialog = dynamic(() => loadTradeTicket().then((m) => m.TradeDialog), {
  loading: (props) => <LoadingContent {...props} floating />,
})

const preloadTradeTicket = () => {
  void loadTradeTicket().catch(() => {})
}

/** For a Yes or No button that opens the ticket. */
export const preloadTradeTicketProps = {
  onPointerEnter: preloadTradeTicket,
  onFocus: preloadTradeTicket,
  onTouchStart: preloadTradeTicket,
}
