import { useState } from 'react'

import { MarketDraft } from 'common/drafts'
import { richTextToString } from 'common/util/parse'
import { Button } from 'web/components/buttons/button'
import { Modal } from 'web/components/layout/modal'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { getMarketType } from './create-contract-types'

export function DraftsModal(props: {
  drafts?: MarketDraft[]
  failed: boolean
  retry: () => void
  close: () => void
  onReset: () => void
  openDraft: (draft: MarketDraft) => void
  pendingDraft?: MarketDraft
  loadDraft: (draft: MarketDraft) => void
  deleteDraft: (id: number) => void
  deletingDraftId: number | null
}) {
  const {
    drafts,
    failed,
    retry,
    close,
    onReset,
    openDraft,
    pendingDraft,
    loadDraft,
    deleteDraft,
    deletingDraftId,
  } = props
  const [reset, setReset] = useState(false)
  const [confirm, setConfirm] = useState<number>()
  return (
    <Modal open setOpen={close} size="md" ariaLabel="Drafts">
      <div className="bg-canvas-0 max-h-[75vh] space-y-4 overflow-auto rounded-2xl p-5">
        <h2 className="text-ink-1000 text-xl font-bold">Drafts</h2>
        {pendingDraft || reset ? (
          <>
            <p>
              {pendingDraft
                ? 'Open “' +
                  (pendingDraft.data.question || 'Untitled draft') +
                  '” and replace the current edits on this device?'
                : 'Clear your current edits and start over? Your saved drafts will stay here.'}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button color="gray-outline" className="min-h-11" onClick={close}>
                Keep editing
              </Button>
              {pendingDraft ? (
                <Button className="min-h-11" onClick={() => loadDraft(pendingDraft)}>
                  Open draft
                </Button>
              ) : (
                <Button color="red" className="min-h-11" onClick={onReset}>
                  Confirm reset
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className="text-primary-700 min-h-11 font-semibold"
              onClick={() => setReset(true)}
            >
              Reset current form
            </button>
            {failed ? (
              <div role="alert">
                Couldn’t load your drafts.{' '}
                <button
                  type="button"
                  className="text-primary-700 min-h-11 font-semibold"
                  onClick={retry}
                >
                  Try again
                </button>
              </div>
            ) : !drafts ? (
              <p role="status">Loading drafts…</p>
            ) : !drafts.length ? (
              <p className="text-ink-700">
                No saved drafts yet. Choose Save draft below the preview to keep a copy here.
              </p>
            ) : (
              drafts.map((draft) => {
                const { data, id } = draft
                const description = data.description && richTextToString(data.description).trim()
                return (
                  <div key={id} className="border-ink-200 space-y-2 rounded-xl border p-3">
                    <h3 className="text-ink-1000 wrap-break-word font-semibold">
                      {data.question || 'Untitled draft'}
                    </h3>
                    <p className="text-ink-700 text-sm">
                      {getMarketType(data.outcomeType)?.label ?? 'Market'} · Saved{' '}
                      <RelativeTimestamp
                        time={data.savedAt ?? new Date(draft.createdAt).getTime()}
                      />
                    </p>
                    {description && (
                      <p className="text-ink-700 line-clamp-2 wrap-break-word text-sm">
                        {description}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        className="min-h-11"
                        onClick={() => openDraft(draft)}
                        disabled={deletingDraftId !== null}
                      >
                        Open
                      </Button>
                      <Button
                        className="min-h-11"
                        color={confirm === id ? 'red' : 'gray-outline'}
                        onClick={() => (confirm === id ? deleteDraft(id) : setConfirm(id))}
                        disabled={deletingDraftId !== null}
                        loading={deletingDraftId === id}
                      >
                        {confirm === id ? 'Confirm delete' : 'Delete'}
                      </Button>
                      {confirm === id && (
                        <Button
                          color="gray-outline"
                          className="min-h-11"
                          onClick={() => setConfirm(undefined)}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
