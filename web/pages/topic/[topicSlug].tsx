import { UserGroupIcon } from '@heroicons/react/24/outline'
import { TopicLeaderboard } from 'web/components/topics/topic-leaderboard'
import { Group, LiteGroup, groupPath } from 'common/group'
import { buildArray } from 'common/util/array'
import { removeUndefinedProps } from 'common/util/object'
import { useState } from 'react'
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
import { AboutEditor } from 'web/components/topics/about-editor'
import { ClubActivity } from 'web/components/club/club-activity'
import { removeEmojis } from 'common/util/string'
import { formatWithCommas } from 'common/util/format'
import { isAdminOrMod } from 'common/user'
import { useInstance } from 'web/lib/instance'
import { AddContractToGroupButton } from 'web/components/topics/add-contract-to-group-modal'

export const getServerSideProps = withServerApi(async (ctx, api) => {
  const slug = String(ctx.params?.topicSlug)
  // The Live tab became Activity: old links open it.
  const tab = ctx.query.tab
  if (typeof tab === 'string' && tab.toLowerCase() === 'live') {
    const url = new URL(ctx.resolvedUrl, 'http://topic.invalid')
    url.searchParams.set('tab', 'activity')
    return { redirect: { destination: url.pathname + url.search, permanent: false } }
  }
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

  const user = useUser()
  const privateUser = usePrivateUser()

  // TODO: let members edit
  const canEdit = isAdminOrMod(user)
  const [addingAbout, setAddingAbout] = useState(false)
  // About also lists the topics around this one, so it always shows.
  const hasAbout = addingAbout || (!!topic.about && !JSONEmpty(topic.about))

  return (
    <Page trackPageView={'group page'} hideFooter>
      <SEO
        title={topic.name}
        description={`${removeEmojis(topic.name)} markets on ${instanceName}`}
        url={groupPath(topic.slug)}
      />
      <Col className="px-4 pt-4 lg:px-8 lg:pt-8">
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
                title: 'Activity',
                content: (
                  <Col className="pt-2">
                    <ClubActivity topicId={topic.id} />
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
              {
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
                    <TopicsSidebar
                      key={topic.id}
                      topicId={topic.id}
                      above={above}
                      below={below}
                      className={hasAbout || canEdit ? 'mt-6' : undefined}
                    />
                  </Col>
                ),
              }
            )}
          />
        </Col>
      </Col>
    </Page>
  )
}

const Details = (props: { topic: Group }) => {
  const { topic } = props
  return (
    <Row className="text-ink-600 mb-6 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <Row className="items-center gap-1.5">
        <UserGroupIcon aria-hidden className="h-4 w-4" />
        <span className="text-ink-700 font-semibold tabular-nums">
          {formatWithCommas(topic.totalMembers ?? 0)}
        </span>
        <span>followers</span>
      </Row>
      <span aria-hidden className="text-ink-400">
        •
      </span>
      <Row className="items-center gap-1">
        <span className="capitalize">{topic.privacyStatus}</span>
        <span>topic</span>
      </Row>
      <span aria-hidden className="text-ink-400">
        •
      </span>
      <Row className="items-center gap-1">
        <span>Created</span>
        <RelativeTimestamp time={topic.createdTime} className="text-ink-600!" />
      </Row>
    </Row>
  )
}
