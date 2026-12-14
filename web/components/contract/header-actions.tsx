import { MenuSeparator } from '@headlessui/react'
import { InformationCircleIcon } from '@heroicons/react/solid'
import { Contract, contractUrl, isMultiCpmm } from 'common/contract'
import { getShareUrl } from 'common/util/share'
import { useState } from 'react'
import { toast } from 'react-hot-toast'
import { CgBlock, CgUnblock } from 'react-icons/cg'
import { FaDroplet } from 'react-icons/fa6'
import { IoDuplicate } from 'react-icons/io5'
import { CopyLinkOrShareButton } from 'web/components/buttons/copy-link-button'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { trackCallback, withTracking } from 'web/lib/service/analytics'
import { PaymentsModal } from 'web/pages/payments'
import TipJar from 'web/public/custom-components/tipJar'
import { duplicateContractHref } from '../buttons/duplicate-contract-button'
import { FollowMarketButton } from '../buttons/follow-market-button'
import { Row } from '../layout/row'
import DropdownMenu from '../widgets/dropdown-menu'
import { getLinkTarget } from '../widgets/linkify'
import { ChangeBannerButton } from './change-banner-button'
import { ContractInfoDialog } from './contract-info-dialog'
import { AddLiquidityModal } from './liquidity-modal'

export function HeaderActions(props: {
  contract: Contract
  // Whether contract.answers holds every answer the market has (see
  // duplicateContractHref)
  hasAllAnswers: boolean
}) {
  const { contract, hasAllAnswers } = props
  const user = useUser()
  const privateUser = usePrivateUser()
  const isCreator = user?.id === contract.creatorId

  const [detailsOpen, setDetailsOpen] = useState(false)
  const [liquidityOpen, setLiquidityOpen] = useState(false)
  const [tippingOpen, setTippingOpen] = useState(false)

  const duplicateHref = duplicateContractHref(contract, hasAllAnswers)

  const isBlocked = privateUser && privateUser.blockedContractIds?.includes(contract.id)

  const onBlock = async () => {
    await toast.promise(api('market/:contractId/block', { contractId: contract.id }), {
      loading: 'Blocking...',
      success: `You'll no longer see this market in your feed or search.`,
      error: 'Could not block this market',
    })
  }
  const onUnblock = async () => {
    await api('market/:contractId/unblock', { contractId: contract.id })
  }

  const addLiquidityPossible = contract.mechanism == 'cpmm-1' || isMultiCpmm(contract)

  const dropdownItems = [
    ...(user && !isCreator
      ? [
          {
            name: 'Tip',
            onClick: () => setTippingOpen(true),
            icon: <TipJar size={20} color="currentcolor" />,
          },
        ]
      : []),
    ...(addLiquidityPossible
      ? [
          {
            name: 'Liquidity',
            onClick: () => {
              setLiquidityOpen(true)
            },
            icon: <FaDroplet className="h-5 w-5" />,
          },
        ]
      : []),
    ...(user
      ? [
          {
            name: 'Duplicate',
            isLink: true,
            onClick: () => {
              trackCallback('duplicate market')
            },
            linkProps: {
              href: duplicateHref,
              target: getLinkTarget(duplicateHref, true),
            },
            icon: <IoDuplicate className="h-5 w-5" />,
          },
        ]
      : []),
    {
      name: 'See info',
      onClick: () => setDetailsOpen(true),
      icon: <InformationCircleIcon className="h-5 w-5" />,
    },
    ...((user || privateUser) && !isCreator
      ? [
          {
            name: 'line',
            nonButtonContent: <MenuSeparator className="bg-ink-400 mx-4 my-2 h-[1px]" />,
          },
        ]
      : []),
    ...(privateUser && !isCreator
      ? [
          {
            name: isBlocked ? 'Unblock' : 'Block',
            onClick: isBlocked
              ? withTracking(onUnblock, 'unblock')
              : withTracking(onBlock, 'block'),
            icon: isBlocked ? <CgUnblock className="h-5 w-5" /> : <CgBlock className="h-5 w-5" />,
            className: isBlocked
              ? ''
              : 'text-orange-600 dark:text-orange-400 data-[focus]:!text-orange-700 dark:data-[focus]:!text-orange-300 data-[focus]:!bg-orange-100 dark:data-[focus]:!bg-ink-100',
          },
        ]
      : []),
  ]

  return (
    <Row className="shrink-0 items-center gap-0.5 sm:gap-1">
      {!contract.coverImageUrl && isCreator && (
        <ChangeBannerButton contract={contract} className="ml-3 first:ml-0" />
      )}
      <FollowMarketButton key={user?.id} contract={contract} user={user} />
      <CopyLinkOrShareButton
        url={getShareUrl(contract, user?.username)}
        tooltip="Copy question share link"
        className="text-ink-600 hover:text-primary-700 min-h-11 min-w-11"
        size="xs"
        eventTrackingName="copy market link"
        trackingInfo={{ contractId: contract.id }}
      >
        <span className="sr-only">Copy market link</span>
      </CopyLinkOrShareButton>
      <DropdownMenu
        buttonClass="min-h-11 min-w-11 justify-center rounded-xl hover:bg-canvas-50"
        items={dropdownItems}
      />
      {detailsOpen && (
        <ContractInfoDialog
          contract={contract}
          user={user}
          open={detailsOpen}
          setOpen={setDetailsOpen}
        />
      )}
      {addLiquidityPossible && liquidityOpen && (
        <AddLiquidityModal contract={contract} isOpen={liquidityOpen} setOpen={setLiquidityOpen} />
      )}
      {user && !isCreator && tippingOpen && (
        <PaymentsModal
          fromUser={user}
          toUser={{
            id: contract.creatorId,
            name: contract.creatorName,
            username: contract.creatorUsername,
            avatarUrl: contract.creatorAvatarUrl ?? '',
          }}
          setShow={setTippingOpen}
          show={tippingOpen}
          groupId={contract.id}
          defaultMessage={`Thanks for making this market! "${
            contract.question
          }" ${contractUrl(contract)}`}
        />
      )}
    </Row>
  )
}
