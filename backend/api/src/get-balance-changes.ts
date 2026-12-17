import { convertTxn } from 'common/db/convert'
import { APIHandler } from 'api/helpers/endpoint'
import { createSupabaseDirectClient, pgp, type SupabaseDirectClient } from 'shared/supabase/init'
import { Bet } from 'common/bet'
import { orderBy, sumBy, uniq } from 'lodash'
import { BetBalanceChange, TxnBalanceChange, BET_BALANCE_CHANGE_TYPES } from 'common/balance-change'
import { Txn } from 'common/txn'
import { filterDefined } from 'common/util/array'
import { toPublicTxn } from 'common/public-txn'
import { LiquidityProvision } from 'common/liquidity-provision'
import { isMultiCpmm, MultiContract } from 'common/contract'
import { getContractsDirect } from 'shared/supabase/contracts'
import { seesUnlistedOf } from 'shared/helpers/auth'

const MAX_ARRAY_LENGTH = 2 ** 32 - 1

// A row as the batch returns it.
type Row = Record<string, any>
// The batch returns a JSON column as text, where pg.map decoded it.
const parsedJson = (value: unknown) => (typeof value === 'string' ? JSON.parse(value) : value)

// A page of a Member's balance log, newest first: Bets, txns and subsidies.
// The page and the Balance that anchors its running balances come from one
// batch, one snapshot, so a Bet placed meanwhile can't put them out of step.
export const getBalanceChanges: APIHandler<'get-balance-changes'> = async (props, auth) => {
  const { userId, before, after, limit, offset } = props
  const includeUnlisted = seesUnlistedOf(auth, userId)
  // An empty changeType has always meant no filter.
  const changeType = props.changeType || undefined

  const isBetType =
    changeType !== undefined && (BET_BALANCE_CHANGE_TYPES as readonly string[]).includes(changeType)
  const fetchBets = !changeType || isBetType
  const fetchTxns = !changeType || !isBetType
  const fetchLiquidity = !changeType || changeType === 'ADD_SUBSIDY'

  // The page is the newest `offset + limit` changes across all sources, so no
  // source needs more than its own newest `offset + limit`. Bounding the txn
  // and liquidity reads keeps one request for a large account (the house
  // account has over a million txns) from loading its whole history.
  // No array is longer than MAX_ARRAY_LENGTH, so a larger offset is always an
  // empty page; checking first also keeps the SQL limit a valid bigint.
  if (!(offset < MAX_ARRAY_LENGTH)) return { changes: [], balance: null }
  const maxPerSource = Math.ceil(offset + limit)

  const pg = createSupabaseDirectClient()
  const none = 'select null where false'
  const [betRows, txnRows, liquidityRows, [member]] = await pg.multi(
    [
      fetchBets ? betBalanceChangesSql(before, after, userId, includeUnlisted) : none,
      fetchTxns
        ? txnBalanceChangesSql(
            before,
            after,
            userId,
            maxPerSource,
            includeUnlisted,
            !isBetType ? changeType : undefined
          )
        : none,
      fetchLiquidity
        ? liquidityBalanceChangesSql(before, after, userId, maxPerSource, includeUnlisted)
        : none,
      pgp.as.format('select balance from users where id = $1', [userId]),
    ].join(';\n')
  )
  const [betBalanceChanges, txnBalanceChanges, liquidityChanges] = await Promise.all([
    getBetBalanceChanges(betRows, after),
    getTxnBalanceChanges(pg, txnRows, userId),
    getLiquidityBalanceChanges(pg, liquidityRows),
  ])

  let allChanges = orderBy(
    [...betBalanceChanges, ...txnBalanceChanges, ...liquidityChanges],
    (change) => change.createdTime,
    'desc'
  )
  if (changeType) {
    allChanges = allChanges.filter((c) => c.type === changeType)
  }
  // The Balance just after the page's newest change: the Balance now, less
  // every newer change. Only a page that follows on from the present, with
  // every type of change, can say.
  const balance =
    member && before === undefined && !changeType
      ? (member as { balance: number }).balance - sumBy(allChanges.slice(0, offset), 'amount')
      : null
  return { changes: allChanges.slice(offset, offset + limit), balance }
}

const txnBalanceChangesSql = (
  before: number | undefined,
  after: number,
  userId: string,
  maxRows: number,
  includeUnlisted: boolean,
  categoryFilter?: string
) => {
  // The user's newest maxRows txns, plus the rest of the oldest millisecond
  // among them, oldest first. The log sorts by millisecond and keeps a
  // millisecond's txns oldest first (in the order they were written: rowid),
  // so this holds every txn a page of maxRows can show, in the order it shows
  // them. Each side of the transfer reads its own index in time order
  // (txns_to_created_time, txns_from_created_time); the from side skips
  // self-transfers, so each txn appears once, as with `to_id or from_id`.
  const visible = `($6 or not exists (
    select 1 from contracts c where c.visibility != 'public'
    and c.id = case
      when txns.from_type = 'CONTRACT' then txns.from_id
      when txns.to_type = 'CONTRACT' then txns.to_id
      else txns.data ->> '$.data.contractId'
    end
  ))`
  return pgp.as.format(
    `with newest as (
      select created_time from (
        select created_time from (
          select created_time from txns
          where to_id = $3
            and created_time >= $2
            and ($1 is null or created_time < $1)
            and ($4 is null or category = $4)
            and ${visible}
          order by created_time desc
          limit $5)
        union all
        select created_time from (
          select created_time from txns
          where from_id = $3
            and to_id <> $3
            and created_time >= $2
            and ($1 is null or created_time < $1)
            and ($4 is null or category = $4)
            and ${visible}
          order by created_time desc
          limit $5)
      )
      order by created_time desc
      limit $5
    ),
    cutoff as (
      select case when count(*) < $5 then $2 else min(created_time) end as since
      from newest
    )
    select txns.*, txns.rowid as seq from txns
      where to_id = $3
        and created_time >= (select since from cutoff)
        and created_time >= $2
        and ($1 is null or created_time < $1)
        and ($4 is null or category = $4)
            and ${visible}
    union all
    select txns.*, txns.rowid as seq from txns
      where from_id = $3
        and to_id <> $3
        and created_time >= (select since from cutoff)
        and created_time >= $2
        and ($1 is null or created_time < $1)
        and ($4 is null or category = $4)
            and ${visible}
    order by created_time, seq`,
    [before ?? null, after, userId, categoryFilter || null, maxRows, includeUnlisted]
  )
}

const getTxnBalanceChanges = async (pg: SupabaseDirectClient, rows: Row[], userId: string) => {
  const balanceChanges = [] as TxnBalanceChange[]
  const txns = rows.map((row) => toPublicTxn(convertTxn(row as Parameters<typeof convertTxn>[0])))
  const contractIds = uniq(filterDefined(txns.map((txn) => getContractIdFromTxn(txn))))
  const userIds = uniq(filterDefined(txns.map((txn) => getOtherUserIdFromTxn(txn, userId))))
  const contracts = await getContractsDirect(contractIds, pg)
  const contractsById = new Map(contracts.map((c) => [c.id, c]))
  const users = await pg.manyOrNone<{ id: string; username: string }>(
    `select id, username from users where id in ($1:list)`,
    [userIds]
  )
  const usersById = new Map(users.map((u) => [u.id, u]))
  for (const txn of txns) {
    const contractId = getContractIdFromTxn(txn)
    const contract = contractId ? contractsById.get(contractId) : undefined
    const otherUserId = getOtherUserIdFromTxn(txn, userId)
    const user = otherUserId ? usersById.get(otherUserId) : undefined
    const balanceChange: TxnBalanceChange = {
      key: txn.id,
      type: txn.category,
      token: txn.token,
      amount: txn.toId === userId ? txn.amount : -txn.amount,
      createdTime: txn.createdTime,
      description: txn.description,
      contract: contract
        ? {
            question: contract.question,
            visibility: contract.visibility,
            slug: contract.slug,
            creatorUsername: contract.creatorUsername,
            token: contract.token,
          }
        : undefined,
      questType: txn.data?.questType,
      user: user ? { username: user.username } : undefined,
    }
    balanceChanges.push(balanceChange)
  }
  return balanceChanges
}

const liquidityBalanceChangesSql = (
  before: number | undefined,
  after: number,
  userId: string,
  maxRows: number,
  includeUnlisted: boolean
) =>
  // The newest maxRows rows the loop below will show. The join and the last
  // condition drop, in SQL, the rows the loop skips, so the limit counts only
  // rows that are shown:
  // - no market: the loop looks the market up by the string data.contractId;
  // - the ante, already shown by its txn: within 100 ms of the market's
  //   creation. As in JS, a JSON null market time counts as 0, and a missing
  //   one (NaN in JS, null here) never matches, hence `is not true`.
  // - a row of amount 0, which only moves LP shares: no mana moved.
  // Plain `desc` (nulls first) matches the contract_liquidity_user_id index,
  // so the scan stops at the limit; a null created_time already fails the
  // `>=` above. The primary key (liquidity_id is unique only per market)
  // breaks ties, so every limit agrees.
  pgp.as.format(
    `select cl.data from contract_liquidity cl
    join contracts c on c.id = cl.data ->> '$.contractId'
    where cl.user_id = $1
    and cl.created_time >= $2
    and ($3 is null or cl.created_time < $3)
    and ($5 or c.visibility = 'public')
    and cl.data ->> '$.answerId' is not null
    and json_type(cl.data, '$.contractId') = 'text'
    and (abs(
      (cl.data ->> '$.createdTime')
      - case json_type(c.data, '$.createdTime')
          when 'null' then 0
          else c.data ->> '$.createdTime'
        end
    ) < 100) is not true
    and ((cl.data ->> '$.amount') = 0) is not true
    order by cl.created_time desc, cl.liquidity_id desc, cl.contract_id desc
    limit $4`,
    [userId, after, before ?? null, maxRows, includeUnlisted]
  )

const getLiquidityBalanceChanges = async (pg: SupabaseDirectClient, rows: Row[]) => {
  const liquidityDocs = rows.map((row) => parsedJson(row.data) as LiquidityProvision)
  const contractIds = uniq(filterDefined(liquidityDocs.map((doc) => doc.contractId)))
  const contracts = await getContractsDirect(contractIds, pg)
  const contractsById = new Map(contracts.map((c) => [c.id, c]))
  // Answer text by id, built once per market (first match wins, as with find).
  const answerTextsByContract = new Map<string, Map<string, string>>()
  const getAnswerText = (contract: MultiContract, answerId: string) => {
    let texts = answerTextsByContract.get(contract.id)
    if (!texts) {
      texts = new Map()
      for (const a of contract.answers) if (!texts.has(a.id)) texts.set(a.id, a.text)
      answerTextsByContract.set(contract.id, texts)
    }
    return texts.get(answerId)
  }
  const liquidityChanges = [] as TxnBalanceChange[]
  for (const doc of liquidityDocs) {
    const contract = contractsById.get(doc.contractId)
    if (!contract) continue
    // We just used the ante txns in the balance log, no need to duplicate them
    if (Math.abs(doc.createdTime - contract.createdTime) < 100) continue
    if (doc.amount === 0) continue
    const balanceChange: TxnBalanceChange = {
      key: doc.id,
      type: 'ADD_SUBSIDY',
      token: 'M$',
      amount: -doc.amount,
      createdTime: doc.createdTime,
      contract: {
        question: contract.question,
        visibility: contract.visibility,
        slug: contract.slug,
        creatorUsername: contract.creatorUsername,
        token: contract.token,
      },
      answerText:
        doc.answerId && isMultiCpmm(contract) ? getAnswerText(contract, doc.answerId) : undefined,
    }
    liquidityChanges.push(balanceChange)
  }
  return liquidityChanges
}

const getOtherUserIdFromTxn = (txn: Txn, userId: string) => {
  if (txn.toType === 'USER' && txn.toId !== userId) {
    return txn.toId
  } else if (txn.fromType === 'USER' && txn.fromId !== userId) {
    return txn.fromId
  }
  return undefined
}
const getContractIdFromTxn = (txn: Txn) => {
  if (txn.fromType === 'CONTRACT') {
    return txn.fromId
  } else if (txn.toType === 'CONTRACT') {
    return txn.toId
  } else if ('data' in txn && txn.data?.contractId) {
    return txn.data.contractId
  }

  return null
}

const betBalanceChangesSql = (
  before: number | undefined,
  after: number,
  userId: string,
  includeUnlisted: boolean
) =>
  pgp.as.format(
    `select
       json_group_array(json_set(cb.data, '$.answerText', a.text)) as bets,
       c.id,
       c.question,
       c.slug,
       c.visibility,
       c.data ->> '$.creatorUsername' as creator_username,
       c.data ->> '$.token' as token
     from contract_bets cb
        join contracts c on cb.contract_id = c.id
        left join answers a on a.id = cb.answer_id
     where
        ($1 is null or cb.updated_time < $1)
        and cb.updated_time >= $2
        and cb.user_id = $3
        and ($4 or c.visibility = 'public')
     group by c.id`,
    [before ?? null, after, userId, includeUnlisted]
  )

const getBetBalanceChanges = (rows: Row[], after: number) => {
  const contractToBets: {
    [contractId: string]: {
      bets: (Bet & { answerText?: string | undefined })[]
      contract: BetBalanceChange['contract']
    }
  } = {}
  for (const row of rows) {
    const bets: (Bet & { answerText?: string })[] = JSON.parse(row.bets)
    contractToBets[row.id] = {
      bets: orderBy(bets, (bet) => bet.createdTime, 'asc'),
      contract: {
        question: row.question,
        slug: row.slug,
        visibility: row.visibility,
        creatorUsername: row.creator_username,
        token: row.token,
      },
    }
  }

  const balanceChanges = [] as BetBalanceChange[]
  for (const contractId of Object.keys(contractToBets)) {
    const { bets, contract } = contractToBets[contractId]

    for (let i = 0; i < bets.length; i++) {
      const bet = bets[i]
      const { isRedemption, isRebalance, outcome, createdTime, amount, shares } = bet as any
      // Bets get their loan amount updated recently, we want to discard them
      if (bet.limitProb === undefined && bet.createdTime < after) continue

      const nextBetExists = i < bets.length - 1
      const nextBetIsRedemption = nextBetExists && bets[i + 1].isRedemption
      // Skip consecutive redemptions ONLY if they are not rebalance bets
      if (isRedemption && !isRebalance && nextBetIsRedemption) continue
      if (isRedemption && !isRebalance && amount === 0) continue

      const { question, visibility, creatorUsername, slug, token } = contract
      const balanceChangeProps = {
        key: bet.id,
        bet: {
          outcome,
          shares,
        },
        contract: {
          question,
          slug,
          visibility,
          creatorUsername,
          token,
        },
        answer:
          bet.answerText && bet.answerId ? { text: bet.answerText, id: bet.answerId } : undefined,
      }
      if (bet.limitProb !== undefined && bet.fills) {
        const fillsInTimeframe = bet.fills.filter((fill) => fill.timestamp > after)
        for (const fill of fillsInTimeframe) {
          const balanceChange = {
            ...balanceChangeProps,
            key: `${bet.id}-${fill.timestamp}`,
            type: 'fill_bet',
            amount: -fill.amount,
            createdTime: fill.timestamp,
          } as BetBalanceChange
          balanceChanges.push(balanceChange)
        }
      } else {
        // Rebalance bets have amount != 0 and represent the actual cash value.
        // Redemption bets had amount == 0 and use Math.abs(shares).
        const changeToBalance = isRedemption && !isRebalance ? Math.abs(shares) : -amount
        const balanceChange = {
          ...balanceChangeProps,
          type: isRedemption ? 'redeem_shares' : amount < 0 ? 'sell_shares' : 'create_bet',
          amount: changeToBalance,
          createdTime,
        } as BetBalanceChange

        balanceChanges.push(balanceChange)
        if (!!bet.loanAmount && bet.loanAmount < 0) {
          balanceChanges.push({
            ...balanceChangeProps,
            key: `${bet.id}-loan-payment`,
            type: 'loan_payment',
            amount: bet.loanAmount + (isRedemption ? (bets[i - 1]?.loanAmount ?? 0) : 0),
            createdTime: createdTime,
          } as BetBalanceChange)
        }
      }
    }
  }
  return balanceChanges
}
