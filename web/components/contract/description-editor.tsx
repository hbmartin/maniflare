import { useState } from 'react'
import { toast } from 'react-hot-toast'

import { MAX_DESCRIPTION_LENGTH, type Contract } from 'common/contract'
import { PlainTextInput, usePlainTextComposer } from 'web/components/composer/plain-text-composer'
import { updateMarket } from 'web/lib/api/api'
import { Button } from '../buttons/button'
import { Row } from '../layout/row'

export function DescriptionEditor({
  contract,
  onClose,
}: {
  contract: Contract
  onClose: () => void
}) {
  const [saving, setSaving] = useState(false)
  const composer = usePlainTextComposer({ defaultValue: contract.description })
  const tooLong = composer.value.length > MAX_DESCRIPTION_LENGTH

  async function save() {
    if (saving || tooLong) return
    setSaving(true)
    try {
      await updateMarket({ contractId: contract.id, description: composer.value.trim() })
      onClose()
    } catch {
      setSaving(false)
      toast.error('Could not save the rules. Your edits are still here.')
    }
  }

  return (
    <>
      <PlainTextInput
        composer={composer}
        label="Rules"
        max={MAX_DESCRIPTION_LENGTH}
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the Member chose to edit
        autoFocus
      />
      <Row className="mt-2 justify-end gap-2">
        <Button color="gray-outline" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={save} loading={saving} disabled={saving || tooLong}>
          Save
        </Button>
      </Row>
    </>
  )
}
