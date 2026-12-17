import {
  CheckCircleIcon,
  ClockIcon,
  DocumentDuplicateIcon,
  DocumentTextIcon,
  HashtagIcon,
  PencilIcon,
  PhotoIcon,
} from '@heroicons/react/20/solid'
import { type ReactNode, useState } from 'react'

import { canAddLiquidity } from 'common/add-liquidity'
import { type Contract, isMultiCpmm } from 'common/contract'
import { useAdmin, useTrusted } from 'web/hooks/use-admin'
import { useUser } from 'web/hooks/use-user'
import { trackCallback } from 'web/lib/service/analytics'
import { duplicateLinkProps } from '../buttons/duplicate-contract-button'
import { LiquidityIcon } from '../icons/liquidity-icon'
import { type DropdownItem } from '../widgets/dropdown-menu'
import { ChangeBannerModal } from './change-banner-button'
import { canBeResolved } from './closed-market-banner'
import { EditCloseTimeModal } from './contract-details'
import { AddLiquidityModal } from './market-dialogs'

/** What the market page opens for Manage's items, and when Resolve early shows. */
export type ManageControls = {
  isClosed: boolean
  showResolver: boolean
  onResolve: () => void
  onEditQuestion: () => void
  onEditRules: () => void
  onEditTopics: () => void
}

/**
 * The creator's tools for their market, as the top of the header's Manage
 * menu. Mods and Admins get them too, marked as a Mod or Admin action, on
 * markets that aren't theirs. Resolve stays in view elsewhere once the
 * market closes: the closed banner carries it.
 */
export function useManageItems(
  contract: Contract,
  // Whether contract.answers holds every answer (see duplicateContractHref)
  hasAllAnswers: boolean,
  controls: ManageControls | undefined
): { canManage: boolean; items: DropdownItem[]; dialogs: ReactNode } {
  const user = useUser()
  const isAdmin = useAdmin()
  const isMod = useTrusted()
  const [closeDateOpen, setCloseDateOpen] = useState(false)
  const [imageOpen, setImageOpen] = useState(false)
  const [liquidityOpen, setLiquidityOpen] = useState(false)

  const isCreator = !!user && user.id === contract.creatorId
  if (!controls || !user || !(isCreator || isAdmin || isMod))
    return { canManage: false, items: [], dialogs: null }

  const { isClosed, showResolver, onResolve, onEditQuestion, onEditRules, onEditTopics } = controls
  const { isResolved, outcomeType } = contract
  const marked = isCreator ? {} : isAdmin ? { adminAction: true } : { modAction: true }
  const hasRules = outcomeType === 'BINARY' || outcomeType === 'MULTIPLE_CHOICE'
  const canEditCloseDate = !isResolved && outcomeType !== 'STONK'
  const canChangeImage = isCreator || isAdmin
  // Only where an add can go through: the modal has nothing to add otherwise.
  const liquidityContract = canAddLiquidity(contract, isClosed) ? contract : undefined
  const canResolveEarly = canBeResolved(contract) && !isResolved && !isClosed && !showResolver
  const icon = (Icon: typeof PencilIcon) => <Icon className="h-5 w-5" aria-hidden />

  const items: DropdownItem[] = [
    { name: 'Edit question', onClick: onEditQuestion, icon: icon(PencilIcon), ...marked },
    ...(canEditCloseDate
      ? [
          {
            name: 'Close date',
            onClick: () => setCloseDateOpen(true),
            icon: icon(ClockIcon),
            ...marked,
          },
        ]
      : []),
    {
      name: hasRules ? 'Rules' : 'Description',
      onClick: onEditRules,
      icon: icon(DocumentTextIcon),
      ...marked,
    },
    ...(canChangeImage
      ? [{ name: 'Image', onClick: () => setImageOpen(true), icon: icon(PhotoIcon), ...marked }]
      : []),
    { name: 'Topics', onClick: onEditTopics, icon: icon(HashtagIcon), ...marked },
    ...(liquidityContract
      ? [
          {
            name: 'Add liquidity',
            onClick: () => setLiquidityOpen(true),
            icon: <LiquidityIcon className="h-5 w-5" />,
            ...marked,
          },
        ]
      : []),
    {
      name: 'Duplicate',
      isLink: true,
      // In a new tab, from a plain link: nothing fetches the large create
      // page ahead, and the copy gets a fresh stamp as it opens.
      linkProps: {
        ...duplicateLinkProps(contract, hasAllAnswers, () => trackCallback('duplicate market')()),
        target: '_blank',
      },
      icon: icon(DocumentDuplicateIcon),
    },
    ...(canResolveEarly
      ? [{ name: 'Resolve early', onClick: onResolve, icon: icon(CheckCircleIcon), ...marked }]
      : []),
  ]

  const dialogs = (
    <>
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
      {/* Once open it stays through the close: the modal stops offering adds itself. */}
      {liquidityOpen && (contract.mechanism === 'cpmm-1' || isMultiCpmm(contract)) && (
        <AddLiquidityModal contract={contract} isOpen={liquidityOpen} setOpen={setLiquidityOpen} />
      )}
    </>
  )
  return { canManage: true, items, dialogs }
}
