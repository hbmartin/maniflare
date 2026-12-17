import { type Contract } from 'common/contract'
import { InfoTip } from 'web/components/widgets/info-tip'
import { DescriptionEditor } from './market-editors'
import { useAdminOrMod } from 'web/hooks/use-admin'
import { useUser } from 'web/hooks/use-user'
import { JSONEmpty } from 'web/lib/util/rich-text'
import { Button } from '../buttons/button'
import { Row } from '../layout/row'
import { CollapsibleContent } from '../widgets/collapsible-content'
import { CreatorBannedFromBettingInfo } from './creator-banned-from-betting-info'

// The market's rules. The Manage bar opens the editor; a creator with no
// rules yet is asked for them here too.
export function ContractDescription(props: {
  contract: Contract
  editing: boolean
  setEditing: (editing: boolean) => void
}) {
  const { contract, editing, setEditing } = props
  const { description, creatorId, creatorBannedFromBetting, outcomeType } = contract
  const isModOrAdmin = useAdminOrMod()
  const user = useUser()
  const isCreator = user?.id === creatorId
  const empty = JSONEmpty(description)
  const hasCriteria = outcomeType === 'BINARY' || outcomeType === 'MULTIPLE_CHOICE'
  const canEdit = isCreator || isModOrAdmin

  if (!hasCriteria && !canEdit && empty && !creatorBannedFromBetting) return null

  return (
    <section className="border-primary-300 bg-primary-50 text-ink-800 rounded-r-xl border-l-[3px] px-4 py-3 [&_p]:my-0">
      <Row className="mb-1 min-w-0 items-center gap-1">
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
      {editing && canEdit ? (
        <DescriptionEditor contract={contract} onClose={() => setEditing(false)} />
      ) : empty && isCreator && hasCriteria ? (
        <Row className="flex-wrap items-center justify-between gap-2">
          <p className="text-ink-700">
            No rules yet. Say what counts as each outcome, so members know what they’re betting on.
          </p>
          <Button size="xs" color="indigo-outline" onClick={() => setEditing(true)}>
            Add rules
          </Button>
        </Row>
      ) : empty ? (
        <p className="text-ink-700">
          {hasCriteria ? 'No rules yet' : 'No description yet.'}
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
        <CollapsibleContent
          key={contract.id}
          mediaSize="md"
          content={description}
          defaultCollapse
          showMorePlacement="bottom"
          fadeClassName="from-primary-50 via-primary-50"
        />
      )}
      {creatorBannedFromBetting && (
        <CreatorBannedFromBettingInfo contract={contract} creatorId={creatorId} />
      )}
    </section>
  )
}
