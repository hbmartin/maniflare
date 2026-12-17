import dynamic from 'next/dynamic'

import { LoadingContent } from '../widgets/loading-content'

// The bet dialogs, kept out of a market page's first load: their code (the
// bet panel, limit orders, the order book) is the largest part of it, and a
// Member reads before they bet. A Bet button starts loading it when a Member
// reaches for it (hover, focus or touch), so it's usually there by the click.
const loadBetDialog = () => import('./bet-dialog')

export const LazyBetDialog = dynamic(() => loadBetDialog().then((m) => m.BetDialog), {
  loading: (props) => <LoadingContent {...props} floating />,
})
export const LazyMultiBetDialog = dynamic(() => loadBetDialog().then((m) => m.MultiBetDialog), {
  loading: (props) => <LoadingContent {...props} floating />,
})

/** Starts loading the bet dialogs. Safe to call often: the import is fetched once. */
export const preloadBetDialog = () => {
  void loadBetDialog().catch(() => {})
}

/** For a Bet button: load the dialog as the Member reaches for it. */
export const preloadBetDialogProps = {
  onPointerEnter: preloadBetDialog,
  onFocus: preloadBetDialog,
  onTouchStart: preloadBetDialog,
}
