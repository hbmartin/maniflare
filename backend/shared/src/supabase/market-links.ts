import {
  LinkParentCandidate,
  MarketLinkRef,
  MarketLinkRelation,
  MarketLinks,
} from 'common/market-links'
import { SupabaseDirectClient, SupabaseTransaction } from './init'

/** A would-be parent, with what getLinkParentError checks. */
export async function getLinkParentCandidate(
  pg: SupabaseDirectClient,
  parentId: string
): Promise<LinkParentCandidate | null> {
  const row = await pg.oneOrNone<{
    id: string
    visibility: string | null
    deleted: boolean | null
    resolution: string | null
    close_time: number | null
    is_child: number
  }>(
    `select c.id, c.visibility, c.deleted, c.resolution, c.close_time,
       exists (select 1 from market_links l where l.child_contract_id = c.id)
         as is_child
     from contracts c
     where c.id = $1`,
    [parentId]
  )
  if (!row) return null
  return {
    id: row.id,
    visibility: row.visibility ?? 'public',
    deleted: !!row.deleted,
    isResolved: row.resolution != null,
    closeTime: row.close_time ? row.close_time : null,
    isChild: !!row.is_child,
  }
}

/** How many markets are linked to this one. */
export async function getLinkedChildCount(
  pg: SupabaseDirectClient,
  contractId: string
) {
  const row = await pg.one<{ count: number }>(
    `select count(*) as count from market_links where parent_contract_id = $1`,
    [contractId]
  )
  return row.count
}

/**
 * Links a child, or moves it to a new parent. The caller has validated both
 * from reads in this tx; a link committed since then could make the parent a
 * child or give the child children, so the batch checks the graph is still
 * one level deep and fails with code 23514 if not.
 */
export async function upsertMarketLink(
  pg: SupabaseTransaction,
  link: {
    childId: string
    parentId: string
    relation: MarketLinkRelation
    createdBy: string
  }
) {
  await pg.none(
    `insert into market_links
       (child_contract_id, parent_contract_id, relation, created_by)
     values ($1, $2, $3, $4)
     on conflict (child_contract_id) do update set
       parent_contract_id = excluded.parent_contract_id,
       relation = excluded.relation,
       created_by = excluded.created_by,
       created_time = $5`,
    [link.childId, link.parentId, link.relation, link.createdBy, Date.now()]
  )
  pg.assert(
    `select 1 from market_links
     where child_contract_id = $1 or parent_contract_id = $2`,
    [link.parentId, link.childId]
  )
}

export async function deleteMarketLink(
  pg: SupabaseDirectClient,
  childId: string,
  authorizedParentId: string
) {
  // A concurrent reparent must not let the previous parent's owner remove
  // the replacement link, so only the link to this parent is deleted.
  const result = await pg.result(
    `delete from market_links
     where child_contract_id = $1 and parent_contract_id = $2`,
    [childId, authorizedParentId]
  )
  return result.rowCount > 0
}

export async function getMarketLinkParent(
  pg: SupabaseDirectClient,
  childId: string
) {
  return await pg.oneOrNone<{
    parent_contract_id: string
    relation: MarketLinkRelation
  }>(
    `select parent_contract_id, relation from market_links
     where child_contract_id = $1`,
    [childId]
  )
}

type MarketLinkRefRow = {
  id: string
  question: string
  slug: string
  creator_id: string
  creator_username: string
  relation: MarketLinkRelation
  close_time: number | null
  is_resolved: number
}

const toMarketLinkRef = (r: MarketLinkRefRow): MarketLinkRef => ({
  id: r.id,
  question: r.question,
  slug: r.slug,
  creatorId: r.creator_id,
  creatorUsername: r.creator_username,
  relation: r.relation,
  closeTime: r.close_time ? r.close_time : null,
  isResolved: !!r.is_resolved,
})

/**
 * What a market's info shows: its parent and the markets linked to it, newest
 * first. A market that isn't public (unlisted or deleted) is never named on
 * another market's page: its links are only flagged or counted, so the info
 * can still offer to remove a link, and won't offer one the API would refuse.
 * A missing visibility counts as public, as in getLinkParentCandidate.
 */
export async function getMarketLinks(
  pg: SupabaseDirectClient,
  contractId: string,
  limit: number
): Promise<MarketLinks> {
  const [parents, children, counts] = await pg.multi(
    `select c.id, c.question, c.slug, c.creator_id,
            c.data ->> '$.creatorUsername' as creator_username, l.relation,
            c.close_time, c.resolution is not null as is_resolved,
            coalesce(c.visibility, 'public') = 'public'
              and coalesce(c.deleted, 0) = 0 as shown
     from market_links l
     join contracts c on c.id = l.parent_contract_id
     where l.child_contract_id = $1;
     select c.id, c.question, c.slug, c.creator_id,
            c.data ->> '$.creatorUsername' as creator_username, l.relation,
            c.close_time, c.resolution is not null as is_resolved
     from market_links l
     join contracts c on c.id = l.child_contract_id
     where l.parent_contract_id = $1
       and coalesce(c.visibility, 'public') = 'public'
       and coalesce(c.deleted, 0) = 0
     order by l.created_time desc, c.id
     limit $2;
     select
       count(*) filter (where coalesce(c.visibility, 'public') = 'public'
         and coalesce(c.deleted, 0) = 0) as shown,
       count(*) filter (where coalesce(c.visibility, 'public') <> 'public'
         or coalesce(c.deleted, 0) <> 0) as hidden
     from market_links l
     join contracts c on c.id = l.child_contract_id
     where l.parent_contract_id = $1;`,
    [contractId, limit]
  )
  const parent = parents[0] as
    | (MarketLinkRefRow & { shown: number })
    | undefined
  return {
    parent: parent?.shown ? toMarketLinkRef(parent) : null,
    parentHidden: !!parent && !parent.shown,
    children: (children as MarketLinkRefRow[]).map(toMarketLinkRef),
    childCount: counts[0]?.shown ?? 0,
    hiddenChildCount: counts[0]?.hidden ?? 0,
  }
}
