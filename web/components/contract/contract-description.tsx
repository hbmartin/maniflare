import clsx from 'clsx'
import { type RefObject, useId, useRef, useState } from 'react'

import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'
import { type Contract } from 'common/contract'
import { Content } from 'web/components/widgets/read-content'
import { InfoTip } from 'web/components/widgets/info-tip'
import { DescriptionEditor } from './market-editors'
import { useAdminOrMod } from 'web/hooks/use-admin'
import { useUser } from 'web/hooks/use-user'
import { Button } from '../buttons/button'
import { Row } from '../layout/row'
import { CreatorBannedFromBettingInfo } from './creator-banned-from-betting-info'

// The market's rules. The Manage menu opens the editor; a creator with no
// rules yet is asked for them here too.
export function ContractDescription(props: {
  contract: Contract
  editing: boolean
  setEditing: (editing: boolean) => void
  /** The unsaved rules, kept by the page while the editor is open. */
  draft: RefObject<string | undefined>
}) {
  const { contract, editing, setEditing, draft } = props
  const { description, creatorId, creatorBannedFromBetting, outcomeType } = contract
  const isModOrAdmin = useAdminOrMod()
  const user = useUser()
  const isCreator = user?.id === creatorId
  const empty = !description?.trim()
  const hasCriteria = outcomeType === 'BINARY' || outcomeType === 'MULTIPLE_CHOICE'
  const canEdit = isCreator || isModOrAdmin
  const missingRules = hasCriteria && empty && !contract.isResolved && !editing

  if (!hasCriteria && !canEdit && empty && !creatorBannedFromBetting) return null

  return (
    <section
      className={clsx(
        'text-ink-800 min-w-0 rounded-xl border px-4 py-3 [&_p]:my-0',
        missingRules
          ? 'border-amber-500/60 bg-amber-50 dark:bg-amber-950/35'
          : 'bg-canvas-0 border-ink-200'
      )}
    >
      <Row className="mb-1 min-w-0 items-center gap-1">
        <h2 className="text-ink-1000 font-bold">
          {hasCriteria ? 'How this resolves' : 'Description'}
        </h2>
        {hasCriteria && (
          <InfoTip title="Resolution">
            Closing stops new bets. Resolution is when the outcome is decided and shares pay out.
            Check the rules here to see what counts as a win.
          </InfoTip>
        )}
      </Row>
      {editing && canEdit ? (
        <DescriptionEditor
          contract={contract}
          draft={draft}
          onClose={() => {
            draft.current = undefined
            setEditing(false)
          }}
        />
      ) : empty && isCreator && hasCriteria ? (
        <Row className="flex-wrap items-center justify-between gap-2">
          <p className="text-ink-700">
            No rules yet. Say what counts as each outcome, so members know what they’re betting on.
          </p>
          <Button
            size="sm"
            color="gray-outline"
            className="min-h-11"
            onClick={() => setEditing(true)}
          >
            Add rules
          </Button>
        </Row>
      ) : empty ? (
        <p className="text-ink-700">
          {hasCriteria ? <strong>No rules yet</strong> : 'No description yet.'}
          {hasCriteria && !isCreator && !contract.isResolved && (
            <>
              {' · '}
              <a className="text-primary-700 font-semibold underline" href="#discussion">
                Ask the creator to clarify
              </a>
            </>
          )}
        </p>
      ) : (
        <RulesText key={contract.id} content={description} />
      )}
      {creatorBannedFromBetting && (
        <CreatorBannedFromBettingInfo contract={contract} creatorId={creatorId} />
      )}
    </section>
  )
}

/**
 * The rules, cut to two lines on phones and to four on wider screens, with
 * More to read the rest. More shows only when there is more.
 */
function RulesText(props: { content: string }) {
  const { content } = props
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLDivElement>(null)

  // The text grows after mount (images and embeds load lazily), so
  // whether it overflows is measured again whenever it changes size.
  useSafeLayoutEffect(() => {
    const outer = box.current
    const inner = text.current
    if (!outer || !inner) return
    const measure = () => setOverflows(inner.offsetHeight > outer.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(inner)
    observer.observe(outer)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="relative">
      <div
        id={id}
        ref={box}
        className={clsx(
          'text-md leading-relaxed',
          !expanded && 'max-h-[3lh] overflow-hidden sm:max-h-[4lh]'
        )}
        // A link or video clipped out of sight can still take focus by Tab:
        // show the rest, so the focused control is in view.
        onFocus={() => {
          if (overflows) setExpanded(true)
        }}
      >
        <div ref={text}>
          <Content size="md" content={content} />
        </div>
      </div>
      {(overflows || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          className={clsx(
            'text-primary-700 text-md font-semibold leading-relaxed hover:underline',
            expanded
              ? 'min-h-11'
              : // Over the end of the last line shown: More is only known once
                // the page has measured the rules, so it takes no room and
                // nothing moves when it appears. Its target is 44px tall.
                'bg-canvas-0 absolute bottom-0 right-0 pl-1 before:absolute before:inset-x-0 before:-inset-y-[9px]'
          )}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? (
            'Less'
          ) : (
            <>
              <span aria-hidden>… </span>More
            </>
          )}
        </button>
      )}
    </div>
  )
}
