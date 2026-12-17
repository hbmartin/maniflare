import { getDisplayProbability } from 'common/calculate'
import type { BinaryContract } from 'common/contract'
import { DAY_MS } from 'common/util/time'
import { WELCOME_BUSY_DAYS, type Welcome } from 'common/welcome'
import { isValidContractSql } from 'shared/supabase/contracts'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

/**
 * The welcome page's figures (decision Q29), in one read: the Mana the
 * caller's Invitation started them with, and the busiest open yes-or-no
 * Market, the one most Members bet on lately.
 */
export const getWelcome: APIHandler<'welcome'> = async (_, auth) => {
  const now = Date.now()
  const [invitations, markets] = await createSupabaseDirectClient().multi(
    [
      `select starting_mana from invitations
      where accepted_user_id = $1
      order by accepted_time desc
      limit 1`,
      // A market's description can be long, and the page doesn't show it.
      `select json_remove(c.data, '$.description') as data, c.unique_bettor_count as traders,
        (select count(distinct b.user_id) from contract_bets b
          where b.contract_id = c.id and b.created_time > $2) as recent_bettors
      from contracts c
      where ${isValidContractSql('c', now)}
        and c.outcome_type = 'BINARY' and c.mechanism = 'cpmm-1' and c.deleted = 0
      order by recent_bettors desc, c.unique_bettor_count desc, c.last_bet_time desc,
        c.created_time desc
      limit 1`,
    ].join(';\n'),
    [auth.uid, now - WELCOME_BUSY_DAYS * DAY_MS]
  )
  const invitation = invitations[0] as { starting_mana: number } | undefined
  const row = markets[0] as { data: BinaryContract; traders: number } | undefined
  return {
    startingMana: invitation?.starting_mana ?? 0,
    market: row
      ? {
          id: row.data.id,
          slug: row.data.slug,
          creatorUsername: row.data.creatorUsername,
          question: row.data.question,
          prob: getDisplayProbability(row.data),
          traders: row.traders,
        }
      : null,
  } satisfies Welcome
}
