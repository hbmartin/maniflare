import { type RefObject, useEffect, useState } from 'react'
import { toast } from 'react-hot-toast'

import { MAX_DESCRIPTION_LENGTH, type Contract } from 'common/contract'
import { MentionsTextarea } from 'web/components/composer/mentions-textarea'
import { PlainTextInput, usePlainTextComposer } from 'web/components/composer/plain-text-composer'
import { updateMarket } from 'web/lib/api/api'
import { Button } from '../buttons/button'
import { Row } from '../layout/row'

export function DescriptionEditor({
  contract,
  draft,
  onClose,
}: {
  contract: Contract
  /**
   * Where the unsaved text is kept, outside this editor: the market page
   * remounts its overview when the market closes, and the edit must survive.
   */
  draft: RefObject<string | undefined>
  onClose: () => void
}) {
  const [saving, setSaving] = useState(false)
  const composer = usePlainTextComposer({ defaultValue: draft.current ?? contract.description })
  const tooLong = composer.value.length > MAX_DESCRIPTION_LENGTH
  useEffect(() => {
    draft.current = composer.value
  }, [draft, composer.value])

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
        renderTextarea={(props) => (
          <MentionsTextarea {...props} priorityUserIds={[contract.creatorId]} />
        )}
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
