import { TopicLeaderboard } from 'web/components/topics/topic-leaderboard'
import { Group, LiteGroup, groupPath } from 'common/group'
import { buildArray } from 'common/util/array'
import { removeUndefinedProps } from 'common/util/object'
import { useState } from 'react'
import { HiOutlineUserGroup } from 'react-icons/hi'
import { SEO } from 'web/components/SEO'
import { JSONEmpty } from 'web/lib/util/rich-text'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Page } from 'web/components/layout/page'
import { QueryUncontrolledTabs, useTabQueryState } from 'web/components/layout/tabs'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { Search } from 'web/components/search'
import { QuestionsTopicTitle } from 'web/components/topics/questions-topic-title'
import { TopicsSidebar } from 'web/components/topics/topics-sidebar'
import { usePrivateUser, useUser } from 'web/hooks/use-user'
import { updateGroup } from 'web/lib/api/api'
import { withServerApi } from 'web/lib/api/server-api'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { AboutEditor } from 'web/components/topics/about-editor'
import { ActivityLog } from 'web/components/activity-log'
import { removeEmojis } from 'common/util/string'
import { formatWithCommas } from 'common/util/format'
import { isAdminOrMod } from 'common/user'
import { useInstance } from 'web/lib/instance'
import { AddContractToGroupButton } from 'web/components/topics/add-contract-to-group-modal'

export const getServerSideProps = withServerApi(async (ctx, api) => {
  const slug = String(ctx.params?.topicSlug)
  const [topic, { above, below }] = await Promise.all([
    api('group/:slug', { slug }),
    api('group/:slug/groups', { slug }),
  ])
  return {
    props: {
      topic: removeUndefinedProps(topic),
      above,
      below,
    },
  }
})

export default function TopicPage(props: { topic: Group; above: LiteGroup[]; below: LiteGroup[] }) {
  const { topic, above, below } = props
  const { name: instanceName } = useInstance()
  const [, setTab] = useTabQueryState()

  const isMobile = useIsMobile()

  const user = useUser()
  const privateUser = usePrivateUser()

  // TODO: let members edit
  const canEdit = isAdminOrMod(user)
  const [addingAbout, setAddingAbout] = useState(false)
  const showAbout = addingAbout || (!!topic.about && !JSONEmpty(topic.about)) || isMobile

  return (
    <Page
      trackPageView={'group page'}
      className="col-span-10! flex grid-cols-10 gap-6 lg:grid"
      hideFooter
    >
      <SEO
        title={topic.name}
        description={`${removeEmojis(topic.name)} markets on ${instanceName}`}
        url={groupPath(topic.slug)}
      />
      <Col className="col-span-7 px-4 pt-4">
        <QuestionsTopicTitle
          topic={topic}
          addAbout={() => {
            setAddingAbout(true)
            void setTab('about')
          }}
        />
        <Details topic={topic} />
        <Col className="w-full">
          <QueryUncontrolledTabs
            className="mb-4"
            labelsParentClassName="gap-1"
            tabs={buildArray(
              {
                title: 'Markets',
                content: (
                  <Search
                    persistPrefix="group-search"
                    additionalFilter={{
                      excludeContractIds: privateUser?.blockedContractIds,
                      excludeUserIds: privateUser?.blockedUserIds,
                    }}
                    contractsOnly
                    defaultFilter="all"
                    defaultSort="score"
                    topicSlug={topic.slug}
                    emptyTopicAction={<AddContractToGroupButton groupSlug={topic.slug} />}
                  />
                ),
              },
              {
                title: 'Live',
                content: (
                  <Col className="pt-2">
                    <ActivityLog count={20} topicSlugs={[topic.slug]} />
                  </Col>
                ),
              },
              {
                title: 'Leaderboard',
                content: (
                  <Col className="pt-4">
                    <TopicLeaderboard topicId={topic.id} />
                  </Col>
                ),
              },
              showAbout && {
                title: 'About',
                content: (
                  <Col className="w-full pt-4">
                    <AboutEditor
                      initialContent={topic.about}
                      onSave={(content) => {
                        updateGroup({
                          id: topic.id,
                          about: content,
                        })
                      }}
                      editing={addingAbout}
                      setEditing={setAddingAbout}
                      canEdit={canEdit}
                      modAction={canEdit}
                    />
                    {isMobile && (
                      <TopicsSidebar
                        key={`${topic.id}-mobile`}
                        topicId={topic.id}
                        above={above}
                        below={below}
                        className="mt-6"
                      />
                    )}
                  </Col>
                ),
              }
            )}
          />
        </Col>
      </Col>

      {!isMobile && (
        <TopicsSidebar
          key={topic.id}
          topicId={topic.id}
          above={above}
          below={below}
          className="col-span-3 w-full justify-self-center px-2 pt-4"
        />
      )}
    </Page>
  )
}

const Details = (props: { topic: Group }) => {
  const { topic } = props
  return (
    <Row className="text-ink-500 mb-6 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <Row className="items-center gap-1.5">
        <HiOutlineUserGroup className="h-4 w-4" />
        <span className="text-ink-700 font-medium">
          {formatWithCommas(topic.totalMembers ?? 0)}
        </span>
        <span>followers</span>
      </Row>
      <span className="text-ink-300">•</span>
      <Row className="items-center gap-1">
        <span className="capitalize">{topic.privacyStatus}</span>
        <span>topic</span>
      </Row>
      <span className="text-ink-300">•</span>
      <Row className="items-center gap-1">
        <span>Created</span>
        <RelativeTimestamp time={topic.createdTime} className="text-ink-500!" />
      </Row>
    </Row>
  )
}
