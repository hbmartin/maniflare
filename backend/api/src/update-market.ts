import { APIError, APIHandler } from 'api/helpers/endpoint'
import { Contract } from 'common/contract'
import { coverEmojiFor } from 'common/util/cover-emoji'
import { DAY_MS } from 'common/util/time'
import { buildArray } from 'common/util/array'
import { addedMentions, mentionedUsernames } from 'common/util/mentions'
import { removeUndefinedProps } from 'common/util/object'
import { isEmpty } from 'lodash'
import { trackPublicEvent } from 'shared/analytics'
import { trackAuditEvent } from 'shared/audit-events'
import { throwErrorIfNotMod, isAdmin, isMod } from 'shared/helpers/auth'
import { getMentionRecipients, lookUpMentions } from 'shared/mentions'
import { createMentionInRulesNotification } from 'shared/notifications/create-new-contract-notif'
import { recordContractEdit } from 'shared/record-contract-edit'
import { createSupabaseDirectClient, type SupabaseDirectClient } from 'shared/supabase/init'
import { getOpenLimitOrdersForUser } from 'shared/expire-limit-orders'
import { cancelLimitOrdersQuery } from 'shared/supabase/bets'
import { broadcastOrders, broadcastUpdatedContract } from 'shared/websockets/helpers'
import { FieldVal, updateData } from 'shared/supabase/utils'
import { getContract, getUser, log } from 'shared/utils'
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'
import { advanceMarketRevision } from 'shared/market-revision'

export const updateMarket: APIHandler<'market/:contractId/update'> = onlyUsersWhoCanPerformAction(
  'updateMarket',
  async (body, auth) => {
    const { contractId, ...fields } = body
    if (isEmpty(fields)) throw new APIError(400, 'Must provide some change to the market')

    // An empty cover URL changes nothing, as none given does; null removes
    // the cover. The write and its broadcast both take this value.
    const coverImageUrl = fields.coverImageUrl === '' ? undefined : fields.coverImageUrl
    const {
      visibility,
      addAnswersMode,
      closeTime,
      sort,
      question,
      display,
      homePageScoreAdjustment,
      homePageScoreAdjustmentDays,
      creatorBannedFromBetting,
      description,
      coverEmoji,
    } = fields

    const pg = createSupabaseDirectClient()
    const contract = await getContract(pg, contractId)
    if (!contract) throw new APIError(404, `Market ${contractId} not found`)
    if (contract.creatorId !== auth.uid) throwErrorIfNotMod(auth)
    if (contract.deleted && !isAdmin(auth))
      throw new APIError(403, 'Deleted markets cannot be edited')

    // The cover the market shows after the edit, for the broadcast: a read
    // fills in the guess when there's no pick (convertContract), so a page
    // holds one, and clearing the pick or a new question changes it.
    const cover =
      coverEmoji !== undefined || question !== undefined
        ? coverEmojiFor({
            question: question ?? contract.question,
            coverEmoji:
              coverEmoji === ''
                ? undefined
                : (coverEmoji ?? (await storedCoverPick(pg, contractId))),
          })
        : undefined

    const isUpdatingHomePageScoreAdjustment =
      homePageScoreAdjustment !== undefined || homePageScoreAdjustmentDays !== undefined

    if (isUpdatingHomePageScoreAdjustment) {
      if (!isAdmin(auth) && !isMod(auth)) {
        throw new APIError(403, 'Only Admins or Mods can update the home page score adjustment')
      }
      if (homePageScoreAdjustment === undefined) {
        throw new APIError(
          400,
          'Must provide homePageScoreAdjustment when updating the home page score adjustment'
        )
      }
      if (homePageScoreAdjustment === null && homePageScoreAdjustmentDays !== undefined) {
        throw new APIError(
          400,
          'Cannot provide homePageScoreAdjustmentDays when clearing the home page score adjustment'
        )
      }
      if (homePageScoreAdjustment !== null && homePageScoreAdjustmentDays === undefined) {
        throw new APIError(
          400,
          'Must provide homePageScoreAdjustmentDays when setting the home page score adjustment'
        )
      }
    }

    if (creatorBannedFromBetting !== undefined) {
      // Only the creator or a mod/admin can set this flag
      if (contract.creatorId !== auth.uid && !isAdmin(auth) && !isMod(auth)) {
        throw new APIError(403, 'Only the creator or a Mod can set the creator betting ban')
      }
      // Only a mod/admin can unset it
      if (
        !creatorBannedFromBetting &&
        contract.creatorId === auth.uid &&
        !isAdmin(auth) &&
        !isMod(auth)
      ) {
        throw new APIError(403, 'Only a Mod or Admin can reverse the creator betting ban')
      }
    }

    if (contract.isResolved && closeTime !== undefined) {
      throw new APIError(403, "A resolved market's close time can't be changed")
    }

    const mentionedMembers = await lookUpMentions(pg, mentionedUsernames(description ?? ''))

    const update = removeUndefinedProps({
      question,
      coverImageUrl,
      closeTime,
      visibility,
      unlistedById: visibility === 'unlisted' ? auth.uid : undefined,
      addAnswersMode,
      sort,
      description,
      // An empty list replaces the last one, as leaving it out wouldn't.
      mentions: description === undefined ? undefined : mentionedMembers.map((m) => m.username),
      display,
      creatorBannedFromBetting,
      coverEmoji: coverEmoji || undefined,
      lastUpdatedTime: Date.now(),
    })
    // An empty pick removes it, and the card guesses again.
    const dataUpdate = {
      ...update,
      coverImageUrl: coverImageUrl === null ? FieldVal.delete() : coverImageUrl,
      ...(coverEmoji === '' && { coverEmoji: FieldVal.delete() }),
    }
    const homePageScoreAdjustmentExpiresAt =
      homePageScoreAdjustment != null && homePageScoreAdjustmentDays != null
        ? Date.now() + homePageScoreAdjustmentDays * DAY_MS
        : null
    await pg.tx(async (tx) => {
      const orders = creatorBannedFromBetting
        ? await getOpenLimitOrdersForUser(tx, contractId, contract.creatorId)
        : []
      const { query, bets } = cancelLimitOrdersQuery(orders)
      await updateData(tx, 'contracts', 'id', {
        id: contractId,
        ...dataUpdate,
      })
      if (isUpdatingHomePageScoreAdjustment) {
        await tx.none(
          `update contracts set home_page_score_adjustment = $2,
           home_page_score_adjustment_expires_at = $3 where id = $1`,
          [contractId, homePageScoreAdjustment, homePageScoreAdjustmentExpiresAt]
        )
      }
      if (orders.length) await tx.multi(query)
      // In the write coordinator, as every edit of a market is: the market
      // was read under its lock, and its revision orders the edit's
      // broadcast against reads (ADR 0009).
      const revision = await advanceMarketRevision(tx, contract)
      tx.afterCommit(() => {
        broadcastUpdatedContract(
          visibility ?? contract.visibility,
          {
            id: contractId,
            ...update,
            ...(cover && { coverEmoji: cover }),
            // Picked, or cleared back to the guess.
            ...(coverEmoji !== undefined && { coverEmojiPicked: coverEmoji !== '' }),
            ...(isUpdatingHomePageScoreAdjustment && {
              homePageScoreAdjustment,
              homePageScoreAdjustmentExpiresAt,
            }),
          } as Partial<Contract> & { id: string },
          revision
        )
        broadcastOrders(bets)
      })
    })

    log(`updated fields: ${Object.keys(fields).join(', ')}`)

    return {
      result: { success: true },
      continue: async () => {
        await updateMarketContinuation(
          contract,
          auth.uid,
          visibility,
          closeTime,
          addAnswersMode,
          question,
          description,
          isUpdatingHomePageScoreAdjustment,
          homePageScoreAdjustment,
          homePageScoreAdjustmentExpiresAt ?? undefined,
          creatorBannedFromBetting
        )
        if (description === undefined || contract.deleted) return
        const { memberIds } = getMentionRecipients(
          addedMentions(contract.description, description),
          mentionedMembers
        )
        const editor = memberIds.length ? await getUser(auth.uid, pg) : undefined
        if (editor)
          await createMentionInRulesNotification(
            editor,
            { ...contract, ...(question && { question }), description },
            memberIds
          )
      },
    }
  }
)

// Note: the contract data passed, which should not be the new data, is saved to the contract_edits table
const updateMarketContinuation = async (
  contract: Contract,
  userId: string,
  visibility: string | undefined,
  closeTime: number | undefined,
  addAnswersMode: string | undefined,
  question: string | undefined,
  description: string | undefined,
  isUpdatingHomePageScoreAdjustment: boolean,
  homePageScoreAdjustment: number | null | undefined,
  homePageScoreAdjustmentExpiresAt: number | undefined,
  creatorBannedFromBetting: boolean | undefined
) => {
  log(`Revalidating contract ${contract.id}.`)
  await trackPublicEvent(
    userId,
    'update market',
    removeUndefinedProps({
      contractId: contract.id,
      visibility,
      closeTime,
      addAnswersMode,
      homePageScoreAdjustment,
      homePageScoreAdjustmentExpiresAt,
    })
  )
  if (isUpdatingHomePageScoreAdjustment) {
    await trackAuditEvent(
      userId,
      'admin update market home page score adjustment',
      contract.id,
      undefined,
      removeUndefinedProps({
        homePageScoreAdjustment,
        homePageScoreAdjustmentExpiresAt,
      })
    )
  }
  if (
    question ||
    closeTime ||
    visibility ||
    description !== undefined ||
    creatorBannedFromBetting !== undefined
  ) {
    await recordContractEdit(
      contract,
      userId,
      buildArray([
        question && 'question',
        closeTime && 'closeTime',
        visibility && 'visibility',
        description !== undefined && 'description',
        creatorBannedFromBetting !== undefined && 'creatorBannedFromBetting',
      ])
    )
  }
}

// The creator's pick as stored, if any: a market as read has the guess in
// its place when there's none.
const storedCoverPick = async (pg: SupabaseDirectClient, contractId: string) => {
  const { pick } = await pg.one<{ pick: string | null }>(
    `select data ->> 'coverEmoji' as pick from contracts where id = $1`,
    [contractId]
  )
  return pick ?? undefined
}
