import { useEffect, useRef, useState } from 'react'

import type { Contract } from 'common/contract'
import { Button } from 'web/components/buttons/button'
import { CoverEmojiPicker } from 'web/components/club-style/cover-emoji-picker'
import { Col } from 'web/components/layout/col'
import { Modal } from 'web/components/layout/modal'
import { Row } from 'web/components/layout/row'
import { ModActionBadge } from 'web/components/moderation/mod-action'
import { updateMarket } from 'web/lib/api/api'

/**
 * Manage's Cover emoji: changes a market's pick, or goes back to the guess
 * from its question. The market page loads it only once it's opened.
 */
export function CoverEmojiModal(props: {
  contract: Contract
  setOpen: (open: boolean) => void
  /** Set when a Mod or Admin changes a market that isn't theirs. */
  marked?: 'mod' | 'admin'
}) {
  const { contract, setOpen, marked } = props
  const picked = coverPick(contract)
  // Unset until the Member chooses: until then the dialog shows the market
  // as it is now, an edit from elsewhere included.
  const [draft, setDraft] = useState<{ value: string | undefined }>()
  const value = draft ? draft.value : picked
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  // A save that lands after this dialog closed leaves the next one open.
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  const save = async () => {
    setSaving(true)
    setFailed(false)
    try {
      // Empty clears the pick, and the market's cover is guessed again.
      await updateMarket({ contractId: contract.id, coverEmoji: value ?? '' })
      if (open.current) setOpen(false)
    } catch {
      if (open.current) setFailed(true)
    } finally {
      if (open.current) setSaving(false)
    }
  }

  return (
    <Modal open setOpen={setOpen} size="md" ariaLabel="Cover emoji">
      <Col className="bg-canvas-0 text-ink-1000 gap-4 rounded-xl px-4 py-6 sm:px-6">
        <CoverEmojiPicker
          question={contract.question}
          value={value}
          onChange={(emoji) => setDraft({ value: emoji })}
        />
        {contract.coverImageUrl && (
          <p className="text-ink-600 text-sm">
            While the market has an image, its card and page show the image instead.
          </p>
        )}
        {failed && (
          <p role="alert" className="text-scarlet-700 text-sm">
            Couldn’t save the cover. Try again.
          </p>
        )}
        <Row className="justify-end gap-2">
          <Button color="gray-outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            color="indigo"
            loading={saving}
            disabled={!draft || draft.value === picked}
            onClick={save}
          >
            {marked && <ModActionBadge admin={marked === 'admin'} className="mr-1" />}
            Save
          </Button>
        </Row>
      </Col>
    </Modal>
  )
}

/** The creator's pick, if any: a read or an edit says whether there is one. */
const coverPick = (contract: Pick<Contract, 'coverEmoji' | 'coverEmojiPicked'>) =>
  contract.coverEmojiPicked ? contract.coverEmoji : undefined
