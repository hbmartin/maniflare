import { Button } from 'web/components/buttons/button'
import { Modal } from 'web/components/layout/modal'

// Picking a template on a draft whose own answers, range or unit the new
// format can't keep asks first, and says what would go (Q25).

export function SwitchFormatModal(props: {
  /** The new format's name, as Create labels it ("Yes or no"). */
  format: string
  /** "Your 4 answers will be cleared." */
  lost: string
  onSwitch: () => void
  onClose: () => void
}) {
  const { format, lost, onSwitch, onClose } = props
  const title = `Switch to ${format}?`
  return (
    <Modal open setOpen={onClose} size="sm" ariaLabel={title}>
      <div className="bg-canvas-0 space-y-4 rounded-2xl p-5">
        <h2 className="text-ink-1000 text-xl font-bold">{title}</h2>
        <p className="text-ink-700">{lost}</p>
        {/* The focus starts on keeping the draft, not on clearing it. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button color="gray-outline" size="lg" onClick={onSwitch}>
            Switch and clear
          </Button>
          <Button color="indigo" size="lg" onClick={onClose} data-autofocus>
            Keep my draft
          </Button>
        </div>
      </div>
    </Modal>
  )
}
