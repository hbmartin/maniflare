import { Button } from 'web/components/buttons/button'
import { Modal } from 'web/components/layout/modal'

// Rules are nudged, not required (Q25): publishing a market with none asks
// first, and Add rules goes back to the field.

export function PublishWithoutRulesModal(props: {
  onAddRules: () => void
  onPublish: () => void
  onClose: () => void
}) {
  const { onAddRules, onPublish, onClose } = props
  return (
    <Modal open setOpen={onClose} size="sm" ariaLabel="Publish without rules?">
      <div className="bg-canvas-0 space-y-4 rounded-2xl p-5">
        <h2 className="text-ink-1000 text-xl font-bold">Publish without rules?</h2>
        <p className="text-ink-700">
          Rules say how you’ll decide the result. Without them, members have to guess what counts
          when they bet.
        </p>
        {/* The focus starts on Add rules, not on publishing. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button color="gray-outline" size="lg" onClick={onPublish}>
            Publish anyway
          </Button>
          <Button color="indigo" size="lg" onClick={onAddRules} data-autofocus>
            Add rules
          </Button>
        </div>
      </div>
    </Modal>
  )
}
