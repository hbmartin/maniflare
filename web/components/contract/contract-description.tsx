import { PencilIcon, PlusIcon } from '@heroicons/react/outline'
import { useState } from 'react'
import { toast } from 'react-hot-toast'

import { MAX_DESCRIPTION_LENGTH, Contract } from 'common/contract'
import { InfoTip } from 'web/components/widgets/info-tip'
import { TextEditor, useTextEditor } from 'web/components/widgets/editor'
import { useAdminOrMod } from 'web/hooks/use-admin'
import { useUser } from 'web/hooks/use-user'
import { updateMarket } from 'web/lib/api/api'
import { JSONEmpty } from 'web/lib/util/rich-text'
import { Button } from '../buttons/button'
import { Row } from '../layout/row'
import { ModActionBadge } from '../moderation/mod-action'
import { CollapsibleContent } from '../widgets/collapsible-content'
import { CreatorBannedFromBettingInfo } from './creator-banned-from-betting-info'

export function ContractDescription({ contract }: { contract: Contract }) {
  const { description, creatorId, creatorBannedFromBetting, outcomeType } = contract
  const isModOrAdmin = useAdminOrMod()
  const user = useUser()
  const isCreator = user?.id === creatorId
  const [editing, setEditing] = useState(false)
  const empty = JSONEmpty(description)
  const hasCriteria = outcomeType === 'BINARY' || outcomeType === 'MULTIPLE_CHOICE'
  const canEdit = isCreator || isModOrAdmin

  if (!hasCriteria && !canEdit && empty && !creatorBannedFromBetting) return null

  return (
    <section className="border-primary-300 bg-primary-50 text-ink-800 rounded-r-xl border-l-[3px] px-4 py-3 [&_p]:my-0">
      <Row className="mb-1 items-center justify-between gap-2">
        <Row className="min-w-0 items-center gap-1">
          <h2 className="text-primary-800 font-semibold">
            {hasCriteria ? 'How this resolves' : 'Description'}
          </h2>
          {hasCriteria && (
            <InfoTip title="Resolution">
              Closing stops new bets. Resolution is when the outcome is decided and shares pay out.
              Check the rules here to see what counts as a win.
            </InfoTip>
          )}
        </Row>
        {canEdit && !editing && (
          <Button
            color={isCreator ? 'gray-white' : 'purple-outline'}
            size="xs"
            className="-my-1 gap-1 !bg-transparent !px-2"
            aria-label={empty ? 'Add description' : 'Edit description'}
            onClick={() => setEditing(true)}
          >
            {!isCreator && <ModActionBadge />}
            {empty ? <PlusIcon className="h-4 w-4" /> : <PencilIcon className="h-4 w-4" />}
            {empty ? 'Add' : 'Edit'}
          </Button>
        )}
      </Row>
      {editing && canEdit ? (
        <DescriptionEditor contract={contract} onClose={() => setEditing(false)} />
      ) : empty ? (
        <p className="text-ink-700">
          {hasCriteria ? 'No resolution rules provided.' : 'No description yet.'}{' '}
          {!isCreator && !contract.isResolved && (
            <a className="text-primary-700 font-semibold underline" href="#discussion">
              Ask the creator to clarify
            </a>
          )}
        </p>
      ) : (
        <CollapsibleContent
          mediaSize="md"
          content={description}
          stateKey={`isCollapsed-contract-${contract.id}`}
          defaultCollapse
          showMorePlacement="bottom"
        />
      )}
      {creatorBannedFromBetting && (
        <CreatorBannedFromBettingInfo contract={contract} creatorId={creatorId} />
      )}
    </section>
  )
}

// Only create the editor when requested. Readers, including the creator, see
// the latest published criteria without a second editor tracking live updates.
function DescriptionEditor({ contract, onClose }: { contract: Contract; onClose: () => void }) {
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
        <Button color="gray" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={save} loading={saving} disabled={!editor || saving}>
          Save
        </Button>
      </Row>
    </>
  )
}
