import { Contract, isMultiCpmm } from 'common/contract'
import { answerCostTiers, getTierIndexFromLiquidity } from 'common/tier'
import { PrivateUser } from 'common/user'
import { buildArray, filterDefined } from 'common/util/array'
import { constructPrefixTsQuery } from 'shared/helpers/search'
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
    orderBy(`${sortByScore} desc`),
    getSearchContractWhereSQL({
      ...rest,
      hideStonks: true,
    }),
    privateUserBlocksSql(privateUser),
    beforeTime && where(`created_time < millis_to_ts($1)`, [beforeTime]),
    lim(args.limit, beforeTime ? 0 : args.offset)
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
          ? "gc.contract_id = contracts.data->>'siblingContractId'"
          : 'gc.contract_id = contracts.id'
      }
      and gc.group_id = any($1)
    )`,
      [filterDefined([groupId, ...(groupIds ?? [])])]
    )
  )
}

export function getSearchContractSQL(
  args: SharedSearchArgs & {
    term: string
    groupId?: string
    searchType: SearchTypes
    groupIds?: string[]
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
  } = args
  const hideStonks = sort === 'score' && !term.length && !groupId

  const whereSql = getSearchContractWhereSQL({ ...args, hideStonks })
  const isUrl = term.startsWith('https://manifold.markets/')
  if (isUrl) {
    const slug = term.split('/').pop()
    return renderSql(
      select(contractColumnsToSelectWithPrefix('contracts')),
      from('contracts'),
      whereSql,
      where('slug = $1', [slug])
    )
  }

  const answersSubQuery = renderSql(
    select('distinct a.contract_id'),
    from('answers a'),
    where(`a.text_fts @@ websearch_to_tsquery('english_extended', $1)`, [term])
  )

  const groupsFilter = groupsFilterSql({ groupId, groupIds, token })

  const userBetsJoin = hasBets === '1' && uid && userBetsJoinSql
  // Normal full text search
  const sql = renderSql(
    select(contractColumnsToSelectWithPrefix('contracts')),
    from('contracts'),
    groupsFilter,
    userBetsJoin,
    searchType === 'answer' &&
      join(
        `(${answersSubQuery}) as matched_answers on matched_answers.contract_id = contracts.id`
      ),

    whereSql,
    term.length && [
      searchType === 'prefix' &&
        where(
          `question_fts @@ to_tsquery('english_extended', $1)`,
          constructPrefixTsQuery(term)
        ),
      searchType === 'without-stopwords' &&
        where(
          `question_fts @@ websearch_to_tsquery('english_extended', $1)`,
          term
        ),
      searchType === 'with-stopwords' &&
        where(
          `question_nostop_fts @@ websearch_to_tsquery('english_nostop_with_prefix', $1)`,
          term
        ),
      searchType === 'description' &&
        where(
          `description_fts @@ websearch_to_tsquery('english_extended', $1)`,
          term
        ),
    ],

    orderBy(getSearchContractSortSQL(sort)),
    beforeTime && where(`created_time < millis_to_ts($1)`, [beforeTime]),
    sqlLimit(limit, beforeTime ? 0 : offset)
  )
  // log('Search SQL:', sql)
  return sql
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
  const filterSQL: FilterSQL = {
    open: 'resolution_time IS NULL AND (close_time > NOW() or close_time is null)',
    closed: 'close_time < NOW() AND resolution_time IS NULL',
    'closing-day': `close_time > now() AND close_time < (now() + interval '1 day' + interval '7 hours') AND resolution_time IS NULL`,
    'closing-week': `close_time > now() AND close_time < (now() + interval '7 days' + interval '7 hours') AND resolution_time IS NULL`,
    'closing-month': `close_time > now() AND close_time < (now() + interval '30 days' + interval '7 hours') AND resolution_time IS NULL`,
    'closing-90-days': `close_time > now() AND close_time < (now() + interval '90 days' + interval '7 hours') AND resolution_time IS NULL`,
    resolved: 'resolution_time IS NOT NULL',
    uncertain: `outcome_type = 'BINARY' AND resolution_time IS NULL AND (close_time > NOW() or close_time is null) AND (contracts.data->>'prob')::numeric BETWEEN 0.3 AND 0.7`,
    all: '',
  }
  const contractTypeFilter =
    contractType === 'ALL'
      ? ''
      : contractType === 'MULTIPLE_CHOICE'
      ? `outcome_type = 'FREE_RESPONSE' OR outcome_type = 'MULTIPLE_CHOICE'`
      : contractType === 'DEPENDENT_MULTIPLE_CHOICE'
      ? `outcome_type = 'MULTIPLE_CHOICE' AND coalesce((contracts.data->>'shouldAnswersSumToOne')::boolean, true) = true`
      : contractType === 'INDEPENDENT_MULTIPLE_CHOICE'
      ? `outcome_type = 'MULTIPLE_CHOICE' AND coalesce((contracts.data->>'shouldAnswersSumToOne')::boolean, true) = false`
      : contractType === 'PSEUDO_NUMERIC'
      ? `outcome_type = 'PSEUDO_NUMERIC' OR outcome_type = 'NUMBER' OR outcome_type = 'MULTI_NUMERIC'`
      : `outcome_type = '${contractType}'`

  const stonkFilter =
    hideStonks && contractType !== 'STONK' ? `outcome_type != 'STONK'` : ''
  const sortFilter =
    sort === 'close-date'
      ? 'close_time > NOW()'
      : sort === '24-hour-vol'
      ? "(contracts.data->>'volume24Hours')::numeric > 0"
      : sort === 'prob-50'
      ? "outcome_type = 'BINARY' AND (contracts.data->>'prob') is not null"
      : ''
  const creatorFilter = creatorId ? `creator_id = '${creatorId}'` : ''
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
        WHEN mechanism in ${MULTI_CPMM_MECHANISMS_SQL} AND jsonb_typeof(contracts.data->'answers') = 'array' AND jsonb_array_length(contracts.data->'answers') > 0
        THEN (coalesce((contracts.data->>'totalLiquidity')::numeric, 0) / jsonb_array_length(contracts.data->'answers'))
        ELSE coalesce((contracts.data->>'totalLiquidity')::numeric, 0)
    END
  ) >= case when mechanism in ${MULTI_CPMM_MECHANISMS_SQL} then ${answerLiquidity} else ${liquidity} end`
    : ''
  const deletedFilter = `deleted = false`
  // User bets filter
  const userBetsWhere =
    hasBets === '1' && uid && where('cm.user_id = $1', [uid])
  const tokenFilter =
    token === 'CASH'
      ? `token = 'CASH'`
      : token === 'MANA'
      ? `token = 'MANA'`
      : token === 'CASH_AND_MANA'
      ? `contracts.data->>'siblingContractId' is not null`
      : ''

  return [
    where(filterSQL[filter]),
    where(stonkFilter),
    where(sortFilter),
    where(contractTypeFilter),
    where(liquidityFilter),
    where(visibilitySQL),
    where(creatorFilter),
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
    sql: `importance_score::numeric desc, unique_bettor_count`,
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
    sql: "(contracts.data->>'volume24Hours')::numeric",
    sortCallback: (c: Contract) => c.volume24Hours,
    order: 'DESC',
  },
  liquidity: {
    sql: `(contracts.data->>'elasticity')::numeric`,
    sortCallback: (c: Contract) => c.elasticity,
    order: 'ASC NULLS LAST',
  },
  subsidy: {
    sql: `coalesce((contracts.data->>'totalLiquidity')::numeric, 0)`,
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
    sql: "COALESCE((contracts.data->>'bountyLeft')::numeric, -1)",
    sortCallback: (c: Contract) =>
      ('bountyLeft' in c ? c.bountyLeft : -1) ?? -1,
    order: 'DESC',
  },
  'prob-descending': {
    sql: "resolution DESC, (contracts.data->>'prob')::numeric",
    sortKeys: (c: Contract) => [c.resolution, 'prob' in c ? c.prob : null],
    keyDirections: [
      { order: 'desc', nullsFirst: true },
      { order: 'desc', nullsFirst: false },
    ],
    order: 'DESC NULLS LAST',
  },
  'prob-ascending': {
    sql: "resolution DESC, (contracts.data->>'prob')::numeric",
    sortKeys: (c: Contract) => [c.resolution, 'prob' in c ? c.prob : null],
    keyDirections: [
      { order: 'desc', nullsFirst: true },
      { order: 'asc', nullsFirst: false },
    ],
    order: 'ASC',
  },
  'prob-50': {
    sql: "abs((contracts.data->>'prob')::numeric - 0.5)",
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
  return `${sortFields[sort].sql} ${sortFields[sort].order}, contracts.id`
}

// Postgres puts nulls first for DESC and last for ASC unless told otherwise.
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
    where(`g.slug = any(array[$1])`, [blockedGroupSlugs])
  )
  return buildArray(
    blockedIds.length > 0 &&
      where(`contracts.creator_id <> all(array[$1])`, [blockedIds]),
    blockedContractIds.length > 0 &&
      where(`contracts.id <> all(array[$1])`, [blockedContractIds]),
    blockedGroupSlugs.length > 0 && where(`not exists (${blockedGroupsQuery})`)
  )
}

const userBetsJoinSql = join(
  `user_contract_metrics cm on cm.contract_id = contracts.id and cm.answer_id is null and cm.has_shares`
)
