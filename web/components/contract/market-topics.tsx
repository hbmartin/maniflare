import dynamic from 'next/dynamic'
import { useGroupsWhereUserHasRole, useTopicsWithContract } from 'web/hooks/use-groups'
import { useState } from 'react'
import { useUser } from 'web/hooks/use-user'
import { PencilIcon, PlusIcon } from '@heroicons/react/20/solid'
import { Modal } from 'web/components/layout/modal'
import { Col } from 'web/components/layout/col'
import { useAdminOrMod } from 'web/hooks/use-admin'
import { Topic } from 'common/group'
import { track } from 'web/lib/service/analytics'
import clsx from 'clsx'
import { TopicTag } from '../topics/topic-tag'
import { MOD_ACTION_TEXT_CLASS } from '../moderation/mod-action'

// The topics editor, with its search and topic creation, opens in a modal:
// loaded when it does, not with the market page.
const ContractTopicsList = dynamic(() =>
  import('web/components/topics/contract-topics-list').then((m) => m.ContractTopicsList)
)

type TopicRowProps = {
  contract: { id: string; creatorId: string }
  topics: Topic[]
  // Set when the Manage menu opens the topics editor; its own button then
  // shows only for a topic's admins who don't have the bar.
  editOpen?: boolean
  setEditOpen?: (open: boolean) => void
}

export function MarketTopics(props: TopicRowProps) {
  const [ownOpen, setOwnOpen] = useState(false)
  const { contract, editOpen, setEditOpen } = props
  const managed = setEditOpen !== undefined
  const open = managed ? !!editOpen : ownOpen
  const setOpen = setEditOpen ?? setOwnOpen
  const user = useUser()
  const isCreator = contract.creatorId === user?.id
  const myEditableGroupIds = useGroupsWhereUserHasRole(user?.id)
  const isMod = useAdminOrMod()
  const canEdit = isMod || isCreator || (myEditableGroupIds && myEditableGroupIds.length > 0)
  const modAction = isMod && !isCreator && !myEditableGroupIds?.length

  const topicPickerProps = useTopicsWithContract(contract.id, props.topics)
  const { topics } = topicPickerProps

  const canEditGroup = (groupId: string) =>
    isCreator || isMod || !!myEditableGroupIds?.includes(groupId)

  return (
    <>
      <div className="group mt-1 flex flex-wrap gap-x-1 gap-y-1 text-sm font-medium">
        {topics.map((t) => (
          <TopicTag
            key={t.id}
            topic={t}
            location="market page"
            onClick={() => {
              track('click category pill on market', {
                contractId: contract.id,
                categoryName: t.name,
              })
            }}
          />
        ))}
        {user && canEdit && !(managed && (isCreator || isMod)) && (
          <button
            aria-label="Edit topics"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setOpen(true)
            }}
            className={clsx(
              'hover:bg-ink-400/20 flex items-center rounded-md text-sm',
              modAction ? MOD_ACTION_TEXT_CLASS : 'text-ink-500',
              topics.length ? 'px-1' : 'px-2'
            )}
          >
            {topics.length ? (
              <PencilIcon className="h-4 w-4 " />
            ) : (
              <>
                <PlusIcon className="mr-1 h-3 " /> Topics
              </>
            )}
          </button>
        )}
      </div>
      {open && (
        <Modal open={open} setOpen={setOpen} size={'md'}>
          <Col className="bg-canvas-0 max-h-[70vh] min-h-60 overflow-auto rounded-md px-4 py-5 sm:px-6 sm:py-6">
            <ContractTopicsList
              canEdit={!!canEdit}
              canEditTopic={canEditGroup}
              modAction={modAction}
              {...topicPickerProps}
            />
          </Col>
        </Modal>
      )}
    </>
  )
}
