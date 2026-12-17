import { PencilIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'
import { useState } from 'react'

import { canAddLiquidity } from 'common/add-liquidity'
import { type Contract } from 'common/contract'
import { useAdmin, useTrusted } from 'web/hooks/use-admin'
import { useUser } from 'web/hooks/use-user'
import { Button, buttonClass } from '../buttons/button'
import { DuplicateLink } from '../buttons/duplicate-contract-button'
import { Row } from '../layout/row'
import { MOD_ACTION_TEXT_CLASS, ModActionBadge } from '../moderation/mod-action'
import DropdownMenu from '../widgets/dropdown-menu'
import { ChangeBannerModal } from './change-banner-button'
import { EditCloseTimeModal } from './contract-details'
import { AddLiquidityModal } from './market-dialogs'
import { canBeResolved } from './closed-market-banner'

/**
 * The creator's tools for their market, in one place. Mods and Admins see it
 * too, marked as a Mod action, for markets that aren't theirs.
 */
export function ManageBar(props: {
  contract: Contract
  isClosed: boolean
  // Whether contract.answers holds every answer (see duplicateContractHref)
  hasAllAnswers: boolean
  showResolver: boolean
  onResolve: () => void
  onEditQuestion: () => void
  onEditRules: () => void
  onEditTopics: () => void
  className?: string
}) {
  const {
    contract,
    isClosed,
    hasAllAnswers,
    showResolver,
    onResolve,
    onEditQuestion,
    onEditRules,
    onEditTopics,
    className,
  } = props
  const user = useUser()
  const isAdmin = useAdmin()
  const isMod = useTrusted()
  const isCreator = !!user && user.id === contract.creatorId
  const [closeDateOpen, setCloseDateOpen] = useState(false)
  const [imageOpen, setImageOpen] = useState(false)
  const [liquidityOpen, setLiquidityOpen] = useState(false)

  if (!user || !(isCreator || isAdmin || isMod)) return null

  const { isResolved, outcomeType } = contract
  const modAction = !isCreator
  const color = 'gray-outline'
  const hasRules = outcomeType === 'BINARY' || outcomeType === 'MULTIPLE_CHOICE'
  const canEditCloseDate = !isResolved && outcomeType !== 'STONK'
  const canChangeImage = isCreator || isAdmin
  // Only where an add can go through: the modal has nothing to add otherwise.
  const liquidityContract = canAddLiquidity(contract, isClosed) ? contract : undefined
  const canResolve = canBeResolved(contract) && !isResolved

  return (
    <nav aria-label="Manage this market" className={className}>
      <Row className="flex-wrap items-center gap-2">
        <span
          className={clsx(
            'inline-flex items-center gap-1 text-sm font-semibold',
            modAction ? MOD_ACTION_TEXT_CLASS : 'text-ink-700'
          )}
        >
          {modAction && <ModActionBadge admin={isAdmin} />}
          Manage
        </span>
        <DropdownMenu
          closeOnClick
          buttonClass={buttonClass('xs', color)}
          buttonContent={
            <Row className="items-center gap-1">
              <PencilIcon className="h-4 w-4" aria-hidden />
              Edit
            </Row>
          }
          items={[
            { name: 'Question', onClick: onEditQuestion },
            ...(canEditCloseDate
              ? [{ name: 'Close date', onClick: () => setCloseDateOpen(true) }]
              : []),
          ]}
        />
        <Button size="xs" color={color} onClick={onEditRules}>
          {hasRules ? 'Rules' : 'Description'}
        </Button>
        {canChangeImage && (
          <Button size="xs" color={color} onClick={() => setImageOpen(true)}>
            Image
          </Button>
        )}
        <Button size="xs" color={color} onClick={onEditTopics}>
          Topics
        </Button>
        {liquidityContract && (
          <Button size="xs" color={color} onClick={() => setLiquidityOpen(true)}>
            Add liquidity
          </Button>
        )}
        {user && (
          // A plain link: the create page is large, and few open it from here,
          // so nothing fetches it ahead, not even on hover.
          <DuplicateLink
            contract={contract}
            hasAllAnswers={hasAllAnswers}
            className={buttonClass('xs', color)}
          >
            Duplicate
          </DuplicateLink>
        )}
        {/* Once it closes, the banner above carries Resolve. */}
        {canResolve && !isClosed && !showResolver && (
          <Button size="xs" color={color} onClick={onResolve}>
            Resolve early
          </Button>
        )}
      </Row>
      {closeDateOpen && (
        <EditCloseTimeModal contract={contract} isOpen setOpen={setCloseDateOpen} />
      )}
      {canChangeImage && (
        <ChangeBannerModal
          open={imageOpen}
          setOpen={setImageOpen}
          canEdit
          adminAction={isAdmin && !isCreator}
          contract={contract}
        />
      )}
      {liquidityContract && liquidityOpen && (
        <AddLiquidityModal
          contract={liquidityContract}
          isOpen={liquidityOpen}
          setOpen={setLiquidityOpen}
        />
      )}
    </nav>
  )
}
