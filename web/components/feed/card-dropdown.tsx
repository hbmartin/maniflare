import clsx from 'clsx'

import { buildArray } from 'common/util/array'
import DropdownMenu, { DropdownItem } from '../widgets/dropdown-menu'
import { useIsFollowing } from 'web/hooks/use-follows'
import { useUser } from 'web/hooks/use-user'
import {
  DotsVerticalIcon,
  MinusCircleIcon,
  PlusCircleIcon,
} from '@heroicons/react/solid'
import { Contract } from 'common/contract'
import { useDisplayUserById } from 'web/hooks/use-user-supabase'

export function FeedDropdown(props: {
  contract: Contract
  itemCreatorId: string | undefined
}) {
  const { contract, itemCreatorId } = props
  const user = useUser()
  const creatorId = itemCreatorId ?? contract.creatorId
  const creator = useDisplayUserById(creatorId)
  const { isFollowing, toggleFollow } = useIsFollowing(user?.id, creatorId)

  const feedCardOptions = buildArray(
    user && {
      name: isFollowing
        ? `Unfollow ${creator?.name ?? contract.creatorName}`
        : `Follow ${creator?.name ?? contract.creatorName}`,
      icon: isFollowing ? (
        <MinusCircleIcon className="h-5 w-5" aria-hidden />
      ) : (
        <PlusCircleIcon className="h-5 w-5" aria-hidden />
      ),
      onClick: toggleFollow,
    }
  ) as DropdownItem[]

  if (!user) return <></>

  return (
    <DropdownMenu
      items={feedCardOptions}
      buttonContent={<DotsVerticalIcon className={clsx('h-5 w-5')} />}
      menuWidth={'w-60'}
      menuItemsClass="bg-canvas-50"
    />
  )
}
