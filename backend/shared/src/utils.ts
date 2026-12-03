import {
  convertAnswer,
  convertContract,
  convertLiquidity,
  convertPrivateUser,
  convertUser,
} from 'common/db/convert'
import type { Row } from 'common/db/types'
import { generateJSON } from '@tiptap/html'
import { APIError, getCloudRunServiceUrl } from 'common/api/utils'
import {
  Contract,
  contractPath,
  isMultiCpmm,
  MarketContract,
  nativeContractColumnsArray,
} from 'common/contract'
import { ContractMetric } from 'common/contract-metric'


import { extensions } from 'common/util/parse'
import { pacificStartOfDayMs } from 'common/streak-snapshot'
import { first, uniq } from 'lodash'
import { log } from 'shared/monitoring/log'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
  SupabaseTransaction,
} from 'shared/supabase/init'
export { log }

export const logMemory = () => {
  const used = process.memoryUsage()
  for (const [k, v] of Object.entries(used)) {
    log(`${k} ${Math.round((v / 1024 / 1024) * 100) / 100} MB`)
  }
}

export function htmlToRichText(html: string) {
  return sanitizeJsonContent(generateJSON(html, extensions))
}

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url, 'https://placeholder.invalid')
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/** Recursively sanitize JSONContent: strip unsafe iframe nodes and link marks */
export function sanitizeJsonContent(node: any): any {
  if (!node) return node
  if (node.type === 'iframe') {
    const src = node.attrs?.src
    if (!src || !isSafeUrl(src)) {
      return null
    }
  }
  // Sanitize link marks (blocks javascript: hrefs via crafted JSONContent)
  if (node.marks) {
    node.marks = node.marks.filter((mark: any) => {
      if (mark.type === 'link' && mark.attrs?.href) {
        return isSafeUrl(mark.attrs.href)
      }
      return true
    })
  }
  if (node.content) {
    node.content = node.content
      .map((child: any) => sanitizeJsonContent(child))
      .filter(Boolean)
  }
  return node
}

export const invokeFunction = async (name: string, body?: unknown) => {
  const response = await fetch(getCloudRunServiceUrl(name), {
    headers: {
      'Content-Type': 'application/json',
    },
    method: 'POST',
    body: JSON.stringify(body ?? {}),
  })

  const json = await response.json()
  if (response.ok) {
    return json
  } else {
    throw new Error(
      `${response.status} invoking ${name}: ${JSON.stringify(json)}`
    )
  }
}


/**
 * Auto-detected and set when running locally but still connecting to remote Supabase/Firebase.
 * Uses local service account credentials.
 */
export const LOCAL_DEV = process.env.GOOGLE_CLOUD_PROJECT == null

/**
 * Set via `.env.local` for running the entire stack locally, including Supabase.
 * This is mainly for external contributors who don't have access to Supabase/Firebase.
 * Also useful for testing major backend changes.
 */
export const LOCAL_ONLY = process.env.LOCAL_ONLY === 'true'

if (LOCAL_ONLY && !LOCAL_DEV) {
  throw new Error('LOCAL_ONLY cannot be true in a deployed environment')
}

/**
 * A deployed instance, as opposed to a local stack run with LOCAL_ONLY.
 * @deprecated in favor of common/src/envs/is-prod.ts
 */
export const isProd = () => !LOCAL_ONLY

export const contractColumnsToSelect = nativeContractColumnsArray.join(',')
export const prefixedContractColumnsToSelect = nativeContractColumnsArray
  .map((col) => `c.${col}`)
  .join(',')
export const contractColumnsToSelectWithPrefix = (prefix: string) =>
  nativeContractColumnsArray.map((col) => `${prefix}.${col}`).join(',')

export const getContract = async (
  pg: SupabaseDirectClient,
  contractId: string
) => {
  const res = await pg.multi(
    `select ${contractColumnsToSelect} from contracts where id = $1 limit 1;
     select * from answers where contract_id = $1 order by "index";`,
    [contractId]
  )
  const contract = first(res[0].map(convertContract))
  const answers = res[1].map(convertAnswer)
  if (contract && 'answers' in contract) {
    contract.answers = answers
  }
  return contract
}

export const getContractAndMetricsAndLiquidities = async (
  pg: SupabaseTransaction,
  unresolvedContract: MarketContract,
  answerId: string | undefined
) => {
  const { id: contractId } = unresolvedContract
  const isMulti = isMultiCpmm(unresolvedContract)
  const sumsToOne = isMulti && unresolvedContract.shouldAnswersSumToOne
  const metricsQuery = sumsToOne
    ? `
     select data, margin_loan, loan from user_contract_metrics
     where contract_id = $1 and
     answer_id is not null`
    : isMulti
    ? `
    select data, margin_loan, loan from user_contract_metrics
      where contract_id = $1
      and (answer_id = $2 or (
            -- Only get summary metric if they've bet on the answer
            answer_id is null and
            exists (
              select 1 from user_contract_metrics ucm
              where ucm.contract_id = $1
              and ucm.answer_id = $2
              )
            )
          )`
    : `select data, margin_loan, loan from user_contract_metrics where contract_id = $1`

  const results = await pg.multi(
    `select ${contractColumnsToSelect} from contracts where id = $1;
     select * from answers where contract_id = $1 order by "index";
     ${metricsQuery};
     select * from contract_liquidity where contract_id = $1`,
    [contractId, answerId]
  )

  const contract = first(results[0].map(convertContract)) as MarketContract
  if (!contract) throw new APIError(404, 'Contract not found')
  const answers = results[1].map(convertAnswer)
  if ('answers' in contract) {
    contract.answers = answers
  }
  // We don't get the summary metric, we recreate them from all the answer metrics
  const contractMetrics = results[2].map(
    (row) =>
      ({
        ...row.data,
        loan: row.loan ?? row.data.loan ?? 0,
        marginLoan: row.margin_loan ?? row.data.marginLoan ?? 0,
      } as ContractMetric)
  )
  const liquidities = results[3].map(convertLiquidity)

  return { contract, contractMetrics, liquidities }
}

export const getContractSupabase = async (contractId: string) => {
  const pg = createSupabaseDirectClient()
  return await getContract(pg, contractId)
}

export const getContractFromSlugSupabase = async (contractSlug: string) => {
  const pg = createSupabaseDirectClient()
  const res = await pg.map(
    `select ${contractColumnsToSelect} from contracts where slug = $1
            limit 1`,
    [contractSlug],
    (row) => convertContract(row)
  )
  return first(res)
}

export const getUser = async (
  userId: string,
  pg: SupabaseDirectClient = createSupabaseDirectClient()
) => {
  return await pg.oneOrNone(
    `select * from users where id = $1 limit 1`,
    [userId],
    convertUser
  )
}
export const getUserAndPrivateUserOrThrow = async (
  userId: string,
  pg: SupabaseDirectClient = createSupabaseDirectClient()
) => {
  const rows = await pg.multi(
    `select * from users where id = $1 limit 1;
           select * from private_users where id = $1 limit 1;`,
    [userId]
  )
  const userRow = rows[0][0] as Row<'users'> | null
  const privateUserRow = rows[1][0] as Row<'private_users'> | null

  if (!userRow || !privateUserRow) {
    throw new APIError(404, 'User or private user not found.')
  }

  return {
    user: convertUser(userRow),
    privateUser: convertPrivateUser(privateUserRow),
  }
}

export const getUsers = async (
  userIds: string[],
  pg: SupabaseDirectClient = createSupabaseDirectClient()
) => {
  const res = await pg.map(
    `select * from users where id in ($1:list)`,
    [uniq(userIds)],
    (row) => convertUser(row)
  )
  return res
}

export const getPrivateUser = async (
  userId: string,
  pg: SupabaseDirectClient = createSupabaseDirectClient()
) => {
  return await pg.oneOrNone(
    `select * from private_users where id = $1 limit 1`,
    [userId],
    convertPrivateUser
  )
}
export const getUserByUsername = async (
  username: string,
  pg: SupabaseDirectClient = createSupabaseDirectClient()
) => {
  const res = await pg.oneOrNone<Row<'users'>>(
    `select * from users where username = $1`,
    username
  )
  return res ? convertUser(res) : null
}

export function contractUrl(contract: Contract) {
  return `https://manifold.markets${contractPath(contract)}`
}

/** When betting streaks last reset: the start of today, Pacific time. */
export const getBettingStreakResetTimeBeforeNow = () =>
  pacificStartOfDayMs(new Date())
