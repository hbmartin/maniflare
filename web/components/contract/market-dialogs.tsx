import dynamic from 'next/dynamic'

import { LoadingContent } from '../widgets/loading-content'

// These controls are mounted only after an explicit action. Keep the image
// exporter, transfer form and management tools out of the first chart render.
export const ContractInfoDialog = dynamic(
  () => import('./contract-info-dialog').then((module) => module.ContractInfoDialog),
  { loading: (props) => <LoadingContent {...props} floating /> }
)
export const AddLiquidityModal = dynamic(
  () => import('./liquidity-modal').then((module) => module.AddLiquidityModal),
  { loading: (props) => <LoadingContent {...props} floating /> }
)
export const PaymentsModal = dynamic(
  () => import('web/pages/send-mana').then((module) => module.PaymentsModal),
  { loading: (props) => <LoadingContent {...props} floating /> }
)
export const ShareBetModal = dynamic(
  () => import('../bet/share-bet').then((module) => module.ShareBetModal),
  { loading: (props) => <LoadingContent {...props} floating /> }
)
