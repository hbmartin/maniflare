import { instanceOrigin } from 'common/instance-origin'
import { Contract, isMultiCpmm } from 'common/contract'
import { answerCostTiers, getTierIndexFromLiquidity } from 'common/tier'
import { PrivateUser } from 'common/user'
import { buildArray, filterDefined } from 'common/util/array'
import { ftsQuery, searchWords, withoutStopwords } from 'shared/helpers/search'
import { NOW_MS } from 'shared/db/sql'
import { DAY_MS, HOUR_MS } from 'common/util/time'
import {
  SearchSort,
  SearchSortDirection,
  SearchSortValue,
} from 'shared/helpers/search-pagination'
import { getContractPrivacyWhereSQLFilter } from 'shared/supabase/contracts'
import {
  from,
  join,
  limit as lim,
  orderBy,
  renderSql,
  select,
  limit as sqlLimit,
  where,
} from 'shared/supabase/sql-builder'
import { contractColumnsToSelectWithPrefix } from 'shared/utils'
import { MULTI_CPMM_MECHANISMS_SQL } from 'common/contract'

type TokenInputType = 'CASH' | 'MANA' | 'ALL' | 'CASH_AND_MANA'

type SharedSearchArgs = {
  filter: string
  contractType: string
  limit: number
  offset: number
  sort: string
  token: TokenInputType
  creatorId?: string
  uid?: string
  hasBets?: string
  liquidity?: number
  beforeTime?: number
  beforeId?: string
}

export const basicSearchSQL = (
  args: SharedSearchArgs & {
    privateUser?: PrivateUser
  }
) => {
  const { sort, privateUser, beforeTime, ...rest } = args
  const sortByScore = sort === 'score' ? 'importance_score' : 'freshness_score'
  const userBetsJoin = args.hasBets === '1' && args.uid && userBetsJoinSql
  const sql = renderSql(
    select(contractColumnsToSelectWithPrefix('contracts')),
    from('contracts'),
    userBetsJoin,
    orderBy(`${sortByScore} desc, contracts.id`),
    getSearchContractWhereSQL({
      ...rest,
      hideStonks: true,
    }),
    privateUserBlocksSql(privateUser),
    beforeTime !== undefined && where(`created_time < $1`, [beforeTime]),
    lim(args.limit, beforeTime === undefined ? args.offset : 0)
  )
  return sql
}

export type SearchTypes =
  | 'without-stopwords'
  | 'with-stopwords'
  | 'description'
  | 'prefix'
  | 'answer'

const groupsFilterSql = (args: {
  groupId?: string
  groupIds?: string[]
  token: TokenInputType
}) => {
  const { groupId, groupIds, token } = args
  return (
    (groupIds?.length || groupId) &&
    where(
      `
    exists (
      select 1 from group_contracts gc
      where ${
        token === 'CASH'
          ? "gc.contract_id = contracts.data ->> '$.siblingContractId'"
          : 'gc.contract_id = contracts.id'
      }
      and gc.group_id in ($1:list)
    )`,
      [filterDefined([groupId, ...(groupIds ?? [])])]
    )
  )
}

export function getSearchContractSQL(
  args: SharedSearchArgs & {
    term: string
    groupId?: string
    searchType?: SearchTypes
    groupIds?: string[]
    privateUser?: PrivateUser
  }
) {
  const {
    term,
    sort,
    offset,
    limit,
    groupId,
    searchType,
    token,
    groupIds,
    uid,
    hasBets,
    beforeTime,
    beforeId,
    privateUser,
  } = args
  const hideStonks = sort === 'score' && !term.length && !groupId
  const userBetsJoin = hasBets === '1' && uid && userBetsJoinSql
  const baseQuery = [
    select(contractColumnsToSelectWithPrefix('contracts')),
    from('contracts'),
    userBetsJoin,
    getSearchContractWhereSQL({ ...args, hideStonks }),
    privateUserBlocksSql(privateUser),
    beforeTime !== undefined &&
      (beforeId === undefined
        ? where('contracts.created_time < $1', [beforeTime])
        : where(
            'contracts.created_time < $1 or (contracts.created_time = $1 and contracts.id > $2)',
            [beforeTime, beforeId]
          )),
    orderBy(getSearchContractSortSQL(sort)),
    sqlLimit(limit, beforeTime === undefined ? offset : 0),
  ]
  const groupsFilter = groupsFilterSql({ groupId, groupIds, token })
  const isUrl = term.startsWith(instanceOrigin() + '/')
  if (isUrl) {
    const slug = term.split('/').pop()
    return renderSql(
      baseQuery,
      groupsFilter,
      where('contracts.slug = $1', [slug])
    )
  }

  if (!term) return renderSql(baseQuery, groupsFilter)

  // Each tier's FTS5 query. Only the most relevant tier keeps stopwords; an
  // empty query (the term was all stopwords) matches nothing, as Postgres's
  // did.
  const words = searchWords(term)
  const significant = withoutStopwords(words)
  const match = (query: string, table = 'contracts_fts') =>
    query
      ? where(
          `contracts.id in (select contract_id from ${table} where ${table} match $1)`,
          [query]
        )
      : where('0')

  return renderSql(
    baseQuery,
    groupsFilter,
    searchType === 'answer' && match(ftsQuery(significant), 'answers_fts'),
    searchType === 'prefix' &&
      match(ftsQuery(significant, { prefix: true, column: 'question' })),
    searchType === 'without-stopwords' &&
      match(ftsQuery(significant, { column: 'question' })),
    searchType === 'with-stopwords' &&
      match(ftsQuery(words, { prefix: true, column: 'question' })),
    searchType === 'description' &&
      match(ftsQuery(significant, { column: 'description' }))
  )
}

function getSearchContractWhereSQL(args: {
  filter: string
  sort?: string
  contractType: string
  creatorId?: string
  uid?: string
  hideStonks?: boolean
  token: TokenInputType
  liquidity?: number
  hasBets?: string
}) {
  const {
    filter,
    sort,
    contractType,
    creatorId,
    uid,
    hideStonks,
    token,
    liquidity,
    hasBets,
  } = args
  type FilterSQL = Record<string, string>
  const closingWithin = (days: number) =>
    `close_time > ${NOW_MS} AND close_time < ${NOW_MS} + ${
      days * DAY_MS + 7 * HOUR_MS
    } AND resolution_time IS NULL`
  const filterSQL: FilterSQL = {
    open: `resolution_time IS NULL AND (close_time > ${NOW_MS} or close_time is null)`,
    closed: `close_time < ${NOW_MS} AND resolution_time IS NULL`,
    'closing-day': closingWithin(1),
    'closing-week': closingWithin(7),
    'closing-month': closingWithin(30),
    'closing-90-days': closingWithin(90),
    resolved: 'resolution_time IS NOT NULL',
    uncertain: `outcome_type = 'BINARY' AND resolution_time IS NULL AND (close_time > ${NOW_MS} or close_time is null) AND contracts.data ->> '$.prob' BETWEEN 0.3 AND 0.7`,
    all: '',
  }
  const contractTypeFilter =
    contractType === 'ALL'
      ? ''
      : contractType === 'MULTIPLE_CHOICE'
      ? `outcome_type = 'FREE_RESPONSE' OR outcome_type = 'MULTIPLE_CHOICE'`
      : contractType === 'DEPENDENT_MULTIPLE_CHOICE'
      ? `outcome_type = 'MULTIPLE_CHOICE' AND coalesce(contracts.data ->> '$.shouldAnswersSumToOne', 1) = 1`
      : contractType === 'INDEPENDENT_MULTIPLE_CHOICE'
      ? `outcome_type = 'MULTIPLE_CHOICE' AND coalesce(contracts.data ->> '$.shouldAnswersSumToOne', 1) = 0`
      : contractType === 'PSEUDO_NUMERIC'
      ? `outcome_type = 'PSEUDO_NUMERIC' OR outcome_type = 'NUMBER' OR outcome_type = 'MULTI_NUMERIC'`
      : `outcome_type = '${contractType}'`

  const stonkFilter =
    hideStonks && contractType !== 'STONK' ? `outcome_type != 'STONK'` : ''
  const sortFilter =
    sort === 'close-date'
      ? `close_time > ${NOW_MS}`
      : sort === '24-hour-vol'
      ? "contracts.data ->> '$.volume24Hours' > 0"
      : sort === 'prob-50'
      ? "outcome_type = 'BINARY' AND contracts.data ->> '$.prob' is not null"
      : ''
  const visibilitySQL = getContractPrivacyWhereSQLFilter(
    uid,
    'contracts.id',
    creatorId
  )
  const answerLiquidity =
    answerCostTiers[getTierIndexFromLiquidity(liquidity ?? 0)]
  const liquidityFilter = liquidity
    ? `(
    CASE
        WHEN mechanism in ${MULTI_CPMM_MECHANISMS_SQL} AND json_type(contracts.data, '$.answers') = 'array' AND json_array_length(contracts.data, '$.answers') > 0
        THEN (coalesce(contracts.data ->> '$.totalLiquidity', 0) * 1.0 / json_array_length(contracts.data, '$.answers'))
        ELSE coalesce(contracts.data ->> '$.totalLiquidity', 0)
    END
  ) >= case when mechanism in ${MULTI_CPMM_MECHANISMS_SQL} then ${answerLiquidity} else ${liquidity} end`
    : ''
  const deletedFilter = `deleted = false`
  // User bets filter
  const userBetsWhere =
    hasBets === '1' && uid && where('cm.user_id = $1', [uid])
  // Every Market on this instance is a mana Market.
  const tokenFilter = token === 'CASH' || token === 'CASH_AND_MANA' ? '0' : ''

  return [
    where(filterSQL[filter]),
    where(stonkFilter),
    where(sortFilter),
    where(contractTypeFilter),
    where(liquidityFilter),
    where(visibilitySQL),
    creatorId && where('creator_id = $1', [creatorId]),
    where(deletedFilter),
    where(tokenFilter),
    userBetsWhere,
  ]
}

type SortOrder = 'ASC' | 'ASC NULLS LAST' | 'DESC' | 'DESC NULLS LAST'
type SortFields = Record<
  string,
  {
    sql: string
    // `order` applies to the LAST expression of `sql`, as in the clause.
    order: SortOrder
    // The JS evaluation of `sql`, which the search API uses to merge the
    // fetched match tiers and cut a page (see sortLikeSql in
    // shared/helpers/search-pagination). It must rank rows exactly as the
    // database does: a single-expression sort gives `sortCallback`; a sort
    // whose `sql` has several expressions gives one key per expression in
    // `sortKeys`, with each expression's direction in `keyDirections`.
    sortCallback?: (c: Contract) => number
    sortKeys?: (c: Contract) => SearchSortValue[]
    keyDirections?: SearchSortDirection[]
  }
>
export const sortFields: SortFields = {
  score: {
    sql: `importance_score desc nulls first, unique_bettor_count`,
    // Term for term what `sql` says. A single callback that fell back to the
    // bettor count when importance was zero ranked popular zero-importance
    // markets above scored ones — an order the database never produces, and
    // one that made pages repeat and skip markets once the tiers were
    // over-fetched (see sortLikeSql).
    sortKeys: (c: Contract) => [c.importanceScore, c.uniqueBettorCount],
    keyDirections: [
      { order: 'desc', nullsFirst: true },
      { order: 'desc', nullsFirst: true },
    ],
    order: 'DESC',
  },
  'daily-score': {
    sql: 'daily_score',
    sortCallback: (c: Contract) => c.dailyScore,
    order: 'DESC',
  },
  'freshness-score': {
    sql: 'freshness_score',
    sortCallback: (c: Contract) => c.freshnessScore,
    order: 'DESC',
  },
  '24-hour-vol': {
    sql: "contracts.data ->> '$.volume24Hours'",
    sortCallback: (c: Contract) => c.volume24Hours,
    order: 'DESC',
  },
  liquidity: {
    sql: "contracts.data ->> '$.elasticity'",
    sortCallback: (c: Contract) => c.elasticity,
    order: 'ASC NULLS LAST',
  },
  subsidy: {
    sql: "coalesce(contracts.data ->> '$.totalLiquidity', 0)",
    sortCallback: (c: Contract) =>
      c.mechanism === 'cpmm-1' || isMultiCpmm(c) ? c.totalLiquidity : 0,
    order: 'DESC',
  },

  'last-updated': {
    sql: 'last_updated_time',
    sortCallback: (c: Contract) => c.lastUpdatedTime,
    order: 'DESC',
  },
  'most-popular': {
    sql: 'unique_bettor_count',
    sortCallback: (c: Contract) => c.uniqueBettorCount,
    order: 'DESC',
  },
  newest: {
    sql: 'created_time',
    sortCallback: (c: Contract) => c.createdTime,
    order: 'DESC',
  },
  'resolve-date': {
    sql: 'resolution_time',
    sortCallback: (c: Contract) => c.resolutionTime ?? 0,
    order: 'DESC NULLS LAST',
  },
  'close-date': {
    sql: 'close_time',
    sortCallback: (c: Contract) => c.closeTime ?? Infinity,
    order: 'ASC',
  },
  random: {
    sql: 'random()',
    sortCallback: () => Math.random(),
    order: 'DESC',
  },
  'bounty-amount': {
    sql: "coalesce(contracts.data ->> '$.bountyLeft', -1)",
    sortCallback: (c: Contract) =>
      ('bountyLeft' in c ? c.bountyLeft : -1) ?? -1,
    order: 'DESC',
  },
  'prob-descending': {
    sql: "resolution DESC NULLS FIRST, contracts.data ->> '$.prob'",
    sortKeys: (c: Contract) => [c.resolution, 'prob' in c ? c.prob : null],
    keyDirections: [
      { order: 'desc', nullsFirst: true },
      { order: 'desc', nullsFirst: false },
    ],
    order: 'DESC NULLS LAST',
  },
  'prob-ascending': {
    sql: "resolution DESC NULLS FIRST, contracts.data ->> '$.prob'",
    sortKeys: (c: Contract) => [c.resolution, 'prob' in c ? c.prob : null],
    keyDirections: [
      { order: 'desc', nullsFirst: true },
      { order: 'asc', nullsFirst: false },
    ],
    order: 'ASC',
  },
  'prob-50': {
    sql: "abs(contracts.data ->> '$.prob' - 0.5)",
    sortCallback: (c: Contract) =>
      Math.abs(((('prob' in c && c.prob) || 0) as number) - 0.5),
    order: 'ASC',
  },
}
function getSearchContractSortSQL(sort: string) {
  // The id tiebreak makes the sort a total order, so `limit n` and
  // `limit 2n` return consistent prefixes and the JS side (sortLikeSql) can
  // reproduce the order exactly — pagination across the merged match tiers
  // depends on both.
  const { sql, order } = sortFields[sort]
  return `${sql} ${SQL_ORDER[order]}, contracts.id`
}

// The orders keep Postgres's defaults, nulls first for DESC and last for ASC,
// which the JS twin reproduces. SQLite's defaults are the opposite, so the
// SQL spells them out.
const SQL_ORDER: Record<SortOrder, string> = {
  ASC: 'ASC NULLS LAST',
  'ASC NULLS LAST': 'ASC NULLS LAST',
  DESC: 'DESC NULLS FIRST',
  'DESC NULLS LAST': 'DESC NULLS LAST',
}

const parseSortOrder = (order: SortOrder): SearchSortDirection => ({
  order: order.startsWith('DESC') ? 'desc' : 'asc',
  nullsFirst: order === 'DESC',
})

/** The JS twin of getSearchContractSortSQL(sort). */
export const getSearchSort = (sort: string): SearchSort => {
  const { sortCallback, sortKeys, keyDirections, order } = sortFields[sort]
  if (sortKeys) return { keys: sortKeys, directions: keyDirections ?? [] }
  if (!sortCallback) throw new Error(`Search sort ${sort} has no JS ordering`)
  return { keys: (c) => [sortCallback(c)], directions: [parseSortOrder(order)] }
}

export const privateUserBlocksSql = (privateUser?: PrivateUser) => {
  const {
    blockedByUserIds,
    blockedContractIds,
    blockedUserIds,
    blockedGroupSlugs,
  } = privateUser ?? {
    blockedByUserIds: [] as string[],
    blockedContractIds: [] as string[],
    blockedUserIds: [] as string[],
    blockedGroupSlugs: [] as string[],
  }
  const blockedIds = blockedUserIds.concat(blockedByUserIds)
  const blockedGroupsQuery = renderSql(
    select('1'),
    from(`group_contracts gc`),
    join(`groups g on gc.group_id = g.id`),
    where(`gc.contract_id = contracts.id`),
    where(`g.slug in ($1:list)`, [blockedGroupSlugs])
  )
  return buildArray(
    blockedIds.length > 0 &&
      where(`contracts.creator_id not in ($1:list)`, [blockedIds]),
    blockedContractIds.length > 0 &&
      where(`contracts.id not in ($1:list)`, [blockedContractIds]),
    blockedGroupSlugs.length > 0 && where(`not exists (${blockedGroupsQuery})`)
  )
}

const userBetsJoinSql = join(
  `user_contract_metrics cm on cm.contract_id = contracts.id and cm.answer_id is null and cm.has_shares = 1`
)
