import clsx from 'clsx'
import { uniqBy } from 'lodash'
import { useRouter } from 'next/router'
import type { ReactNode } from 'react'

import { Group } from 'common/group'
import { buildArray } from 'common/util/array'
import { removeEmojis } from 'common/util/string'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { ManifoldLogo } from 'web/components/nav/manifold-logo'
import { Search } from 'web/components/search'
import { useTrendingTopics, useUserTrendingTopics } from 'web/components/search/query-topics'
import { useIsMobile } from 'web/hooks/use-is-mobile'
import { usePrivateUser, useUser } from 'web/hooks/use-user'

export default function BrowsePage() {
  const user = useUser()

  return (
    <Page
      trackPageView="questions page"
      className="min-w-0 lg:px-4"
      renderContent={(mobileMenu) => (
        <>
          {!user && (
            <div className="px-3 py-0.5 lg:hidden">
              <ManifoldLogo className="!px-0" />
            </div>
          )}
          <BrowsePageContent searchAction={mobileMenu} />
        </>
      )}
    />
  )
}

export function BrowsePageContent(props: { searchAction?: ReactNode }) {
  const user = useUser()
  const isMobile = useIsMobile()
  const router = useRouter()
  const { q } = router.query
  // Allow users to browse without keyboard popping up on mobile.
  const autoFocus = !isMobile && !q
  const privateUser = usePrivateUser()
  const persistPrefix = `browse-${user?.id ?? 'anonymous'}`

  const trendingTopics = useTrendingTopics(50, 'home-page-trending-topics') as Group[]
  const userTrendingTopics = useUserTrendingTopics(user, 25)

  const initialTopics = combineGroupsByImportance(trendingTopics ?? [], userTrendingTopics ?? [])

  return (
    <Col className={clsx('relative col-span-8 mx-auto w-full')}>
      <Search
        key={persistPrefix}
        showTopicsFilterPills
        showHotTopics
        searchAction={props.searchAction}
        persistPrefix={persistPrefix}
        // eslint-disable-next-line jsx-a11y/no-autofocus -- Keep desktop Browse keyboard search ready on a blank visit; mobile and linked queries skip focus.
        autoFocus={autoFocus}
        additionalFilter={{
          excludeContractIds: privateUser?.blockedContractIds,
          excludeGroupSlugs: buildArray(privateUser?.blockedGroupSlugs),
          excludeUserIds: buildArray(privateUser?.blockedUserIds, privateUser?.blockedByUserIds),
        }}
        useUrlParams
        isWholePage
        headerClassName={'pt-0 px-2'}
        defaultFilter="all"
        defaultSort="newest"
        initialTopics={initialTopics}
      />
    </Col>
  )
}

const combineGroupsByImportance = (resultGroups: Group[], myGroups: Group[]) => {
  const combined = [
    ...myGroups,
    ...resultGroups.filter((g) => !myGroups.map((g) => g.id).includes(g.id)),
  ]

  return uniqBy(combined, (g) => removeEmojis(g.name).toLowerCase())
}
