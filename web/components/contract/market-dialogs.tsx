import dynamic from 'next/dynamic'

// These controls are mounted only after an explicit action. Keep the image
// exporter, transfer form and management tools out of the first chart render.
function LoadingDialog({
  error,
  retry,
  pastDelay,
}: {
  error?: Error | null
  retry?: () => void
  pastDelay?: boolean
}) {
  if (!error && !pastDelay) return null
  return (
    <span
      role="status"
      className="bg-canvas-0 text-ink-900 border-ink-200 fixed left-1/2 top-4 z-[60] -translate-x-1/2 rounded-xl border px-4 py-3 text-sm shadow-lg"
    >
      {error ? (
        <button type="button" onClick={retry} className="text-primary-700 min-h-11 font-semibold">
          Couldn’t load. Try again
        </button>
      ) : (
        'Loading…'
      )}
    </span>
  )
}

export const ContractInfoDialog = dynamic(
  () => import('./contract-info-dialog').then((module) => module.ContractInfoDialog),
  { loading: LoadingDialog }
)
export const AddLiquidityModal = dynamic(
  () => import('./liquidity-modal').then((module) => module.AddLiquidityModal),
  { loading: LoadingDialog }
)
export const PaymentsModal = dynamic(
  () => import('web/pages/payments').then((module) => module.PaymentsModal),
  { loading: LoadingDialog }
)
export const ShareBetModal = dynamic(
  () => import('../bet/share-bet').then((module) => module.ShareBetModal),
  { loading: LoadingDialog }
)
