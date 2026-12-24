import { MenuSeparator } from '@headlessui/react'
import {
  ChevronDownIcon,
  DocumentDuplicateIcon,
  EyeIcon,
  InformationCircleIcon,
  NoSymbolIcon,
} from '@heroicons/react/20/solid'
import { Contract, contractUrl, isMultiCpmm } from 'common/contract'
import { getShareUrl } from 'common/util/share'
import { useState } from 'react'
import { toast } from 'react-hot-toast'
import { CopyLinkOrShareButton } from 'web/components/buttons/copy-link-button'
import { LiquidityIcon } from 'web/components/icons/liquidity-icon'
import { isBlocked as isUserBlocked, usePrivateUser, useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { trackCallback, withTracking } from 'web/lib/service/analytics'
import TipJar from 'web/public/custom-components/tipJar'
import { duplicateLinkProps } from '../buttons/duplicate-contract-button'
import { FollowMarketButton } from '../buttons/follow-market-button'
import { Row } from '../layout/row'
import DropdownMenu from '../widgets/dropdown-menu'
import { type ManageControls, useManageItems } from './manage-menu'
import { AddLiquidityModal, ContractInfoDialog, PaymentsModal } from './market-dialogs'
import { ReactButton } from './react-button'

/**
 * Follow, the heart, Share and a menu. For the creator, Mods and Admins the
 * menu is Manage, with the market's tools at its top; for everyone else it's
 * ⋯ with Tip, Liquidity, Duplicate, See info and Block. Pinned over the page,
 * the row gives the question room: Follow is just its icon, and the heart and
 * Share wait at the top of the page.
 */
export function HeaderActions(props: {
  contract: Contract
  // Whether contract.answers holds every answer the market has (see
  // duplicateContractHref)
  hasAllAnswers: boolean
  manage?: ManageControls
  pinned?: boolean
}) {
  const { contract, hasAllAnswers, manage, pinned } = props
  const user = useUser()
  const privateUser = usePrivateUser()
  const isCreator = user?.id === contract.creatorId

  const [detailsOpen, setDetailsOpen] = useState(false)
  const [liquidityOpen, setLiquidityOpen] = useState(false)
  const [tippingOpen, setTippingOpen] = useState(false)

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

  const managed = useManageItems(contract, hasAllAnswers, manage)
  // Anyone can look at a market's Liquidity, closed or not; adding is the
  // modal's to offer. Manage's own Add liquidity sits above it while an add
  // can go through.
  const hasLiquidity = contract.mechanism == 'cpmm-1' || isMultiCpmm(contract)

  const dropdownItems = [
    ...managed.items,
    ...(managed.canManage
      ? [
          {
            name: 'manage-line',
            nonButtonContent: <MenuSeparator className="bg-ink-400 mx-4 my-2 h-px" />,
          },
        ]
      : []),
    ...(user && !isCreator
      ? [
          {
            name: 'Tip',
            onClick: () => setTippingOpen(true),
            icon: <TipJar size={20} color="currentcolor" />,
          },
        ]
      : []),
    ...(hasLiquidity
      ? [
          {
            name: 'Liquidity',
            onClick: () => {
              setLiquidityOpen(true)
            },
            icon: <LiquidityIcon className="h-5 w-5" />,
          },
        ]
      : []),
    ...(user && !managed.canManage
      ? [
          {
            name: 'Duplicate',
            isLink: true,
            // In a new tab, from a plain link: nothing fetches the large
            // create page ahead, and the copy gets a fresh stamp as it opens.
            linkProps: {
              ...duplicateLinkProps(contract, hasAllAnswers, () =>
                trackCallback('duplicate market')()
              ),
              target: '_blank',
            },
            icon: <DocumentDuplicateIcon className="h-5 w-5" />,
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
            nonButtonContent: <MenuSeparator className="bg-ink-400 mx-4 my-2 h-px" />,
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
            icon: isBlocked ? (
              <EyeIcon className="h-5 w-5" />
            ) : (
              <NoSymbolIcon className="h-5 w-5" />
            ),
          },
        ]
      : []),
  ]

  return (
    <Row className="shrink-0 items-center gap-0.5 sm:gap-1">
      <FollowMarketButton key={user?.id} contract={contract} user={user} iconOnly={pinned} />
      {/* Hidden rather than unmounted while pinned: the heart reads its state
          when it mounts, and the toolbar pins and unpins as the page scrolls. */}
      <div className={pinned ? 'hidden' : 'contents'}>
        {/* The heart: a reaction, with its count. Liking notifies the creator. */}
        {!isUserBlocked(privateUser, contract.creatorId) && (
          <ReactButton
            user={user}
            size="xs"
            className="min-h-11 min-w-11"
            heartClassName="h-5! w-5!"
            contentId={contract.id}
            contentType="contract"
            contentCreatorId={contract.creatorId}
            contentText={contract.question}
            trackingLocation="contract page"
          >
            <span className="sr-only">Like this market</span>
          </ReactButton>
        )}
        <CopyLinkOrShareButton
          url={getShareUrl(contract, user?.username)}
          tooltip="Copy market link"
          className="text-ink-600 hover:text-primary-700 min-h-11 min-w-11"
          size="xs"
          eventTrackingName="copy market link"
          trackingInfo={{ contractId: contract.id }}
        >
          <span className="sr-only">Copy market link</span>
        </CopyLinkOrShareButton>
      </div>
      {managed.canManage ? (
        <DropdownMenu
          closeOnClick
          label=""
          menuWidth="w-56"
          buttonClass="text-ink-800! hover:text-ink-1000 border-ink-200 min-h-11 gap-1 rounded-xl border px-3 font-semibold hover:bg-canvas-50"
          buttonContent={
            <>
              Manage
              <ChevronDownIcon className="h-5 w-5" aria-hidden />
            </>
          }
          items={dropdownItems}
        />
      ) : (
        <DropdownMenu
          closeOnClick
          // Out by the 12px its glyph sits in, so the glyph ends on the content's edge.
          buttonClass="-mr-3 min-h-11 min-w-11 justify-center rounded-xl hover:bg-canvas-50"
          items={dropdownItems}
        />
      )}
      {managed.dialogs}
      {detailsOpen && (
        <ContractInfoDialog
          contract={contract}
          user={user}
          open={detailsOpen}
          setOpen={setDetailsOpen}
        />
      )}
      {hasLiquidity && liquidityOpen && (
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
          defaultMessage={`Thanks for making this market. "${
            contract.question
          }" ${contractUrl(contract)}`}
        />
      )}
    </Row>
  )
}
