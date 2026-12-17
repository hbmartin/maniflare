import { useState } from 'react'
import { toast } from 'react-hot-toast'

import { MAX_DESCRIPTION_LENGTH, type Contract } from 'common/contract'
import { TextEditor, useTextEditor } from 'web/components/widgets/editor'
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
  const editor = useTextEditor({
    size: 'md',
    max: MAX_DESCRIPTION_LENGTH,
    defaultValue: contract.description,
  })

  async function save() {
    if (!editor || saving) return
    setSaving(true)
    try {
      await updateMarket({
        contractId: contract.id,
        descriptionJson: JSON.stringify(editor.getJSON()),
      })
      onClose()
    } catch {
      setSaving(false)
      toast.error('Could not save the description. Your edits are still here.')
    }
  }

  return (
    <>
      <TextEditor editor={editor} />
      <Row className="mt-2 justify-end gap-2">
        <Button color="gray-outline" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={save} loading={saving} disabled={!editor || saving}>
          Save
        </Button>
      </Row>
    </>
  )
}
