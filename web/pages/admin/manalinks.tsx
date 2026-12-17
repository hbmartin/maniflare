import { useState } from 'react'
import { groupBy } from 'lodash'

import { User } from 'common/user'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { Row } from 'web/components/layout/row'
import { CreateLinksButton } from 'web/components/manalinks/create-links-button'
import { SEO } from 'web/components/SEO'
import { withServerApi } from 'web/lib/api/server-api'
import { linkClaimed, ManalinkCardFromView } from 'web/components/manalink-card'
import { Pagination } from 'web/components/widgets/pagination'
import ShortToggle from 'web/components/widgets/short-toggle'
import { useCanSendMana } from 'web/hooks/use-can-send-mana'
import type { ManalinkClaim, ManalinkInfo } from 'common/manalink'

type LinkAndClaims = { link: ManalinkInfo; claims: ManalinkClaim[] }

const LINKS_PER_PAGE = 24

// Manalinks are an Admin tool: for anyone else the page isn't there.
export const getServerSideProps = withServerApi(async (_ctx, api) => {
  const [user, { manalinks, claims }] = await Promise.all([
    api('me', {}),
    api('get-my-manalinks', {}),
  ])
  if (user.role !== 'admin') return { notFound: true }
  const claimsByLinkId = groupBy(claims, (c) => c.manalinkId)
  const userLinks = manalinks.map((l) => ({
    link: l,
    claims: claimsByLinkId[l.slug] ?? [],
  }))
  return { props: { user, userLinks } }
})

export default function ManalinksPage(props: { user: User; userLinks: LinkAndClaims[] }) {
  const { user, userLinks } = props
  const [highlightedSlug, setHighlightedSlug] = useState('')
  const [showDisabled, setShowDisabled] = useState(false)
  const displayedLinks = showDisabled
    ? userLinks
    : userLinks.filter((l) => !linkClaimed(l.link, l.claims.length))
  const { canSend, message } = useCanSendMana(user)

  return (
    <Page trackPageView={'manalinks page'}>
      <SEO
        title="Manalinks"
        description="Links that pay mana to the member who claims them."
        url="/admin/manalinks"
      />
      <Col className="w-full px-4 pb-10 lg:px-8">
        <PageHeader title="Manalinks">
          <CreateLinksButton
            user={user}
            highlightedSlug={highlightedSlug}
            setHighlightedSlug={setHighlightedSlug}
          />
        </PageHeader>
        <p>
          Create links that pay mana to the member who opens one and selects Claim. Share them
          anywhere members will see them.
        </p>

        <Row className="mb-2 mt-6 flex-wrap items-center justify-between gap-2">
          <SectionHeading>Your Manalinks</SectionHeading>
          <Row className="text-ink-600 items-center gap-4 text-sm">
            Include claimed and expired links
            <ShortToggle
              ariaLabel="Include claimed and expired links"
              on={showDisabled}
              setOn={setShowDisabled}
            />
          </Row>
        </Row>
        {canSend ? (
          <ManalinksDisplay items={displayedLinks} highlightedSlug={highlightedSlug} />
        ) : (
          <p className="text-ink-600">{message}</p>
        )}
      </Col>
    </Page>
  )
}

function ManalinksDisplay(props: { items: LinkAndClaims[]; highlightedSlug: string }) {
  const { items, highlightedSlug } = props
  const [page, setPage] = useState(0)
  const start = page * LINKS_PER_PAGE
  const end = start + LINKS_PER_PAGE
  const displayedItems = items.slice(start, end)

  if (items.length === 0) {
    return <p className="text-ink-600">You don't have any active Manalinks.</p>
  } else {
    return (
      <>
        <Col className="grid w-full gap-4 md:grid-cols-2">
          {displayedItems.map((item) => (
            <ManalinkCardFromView
              key={item.link.slug}
              info={item.link}
              claims={item.claims}
              highlightedSlug={highlightedSlug}
            />
          ))}
        </Col>
        <Pagination
          page={page}
          pageSize={LINKS_PER_PAGE}
          totalItems={items.length}
          setPage={setPage}
          className="bg-transparent"
        />
      </>
    )
  }
}
