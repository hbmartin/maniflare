import { JSONContent } from '@tiptap/core'
import { APIError, APIHandler } from 'api/helpers/endpoint'
import { Contract } from 'common/contract'
import { DAY_MS } from 'common/util/time'
import { buildArray } from 'common/util/array'
import { removeUndefinedProps } from 'common/util/object'
import { isEmpty } from 'lodash'
import { trackPublicEvent } from 'shared/analytics'
import { trackAuditEvent } from 'shared/audit-events'
import { throwErrorIfNotMod, isAdmin, isMod } from 'shared/helpers/auth'
import { recordContractEdit } from 'shared/record-contract-edit'
import {
  updateContract,
  updateContractNativeColumns,
} from 'shared/supabase/contracts'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getOpenLimitOrdersForUser } from 'shared/expire-limit-orders'
import { cancelLimitOrdersQuery } from 'shared/supabase/bets'
import {
  broadcastOrders,
  broadcastUpdatedContract,
} from 'shared/websockets/helpers'
import { FieldVal, updateData } from 'shared/supabase/utils'
import { anythingToRichText } from 'shared/tiptap'
import { getContract, log } from 'shared/utils'
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'

export const updateMarket: APIHandler<'market/:contractId/update'> =
  onlyUsersWhoCanPerformAction('updateMarket', async (body, auth) => {
    const { contractId, ...fields } = body
    if (isEmpty(fields))
      throw new APIError(400, 'Must provide some change to the contract')

    const {
      visibility,
      addAnswersMode,
      closeTime,
      sort,
      question,
      coverImageUrl,
      display,
      homePageScoreAdjustment,
      homePageScoreAdjustmentDays,
      creatorBannedFromBetting,

      description: raw,
      descriptionHtml: html,
      descriptionMarkdown: markdown,
      descriptionJson: jsonString,
    } = fields

    const description = anythingToRichText({ raw, html, markdown, jsonString })
    const pg = createSupabaseDirectClient()
    const contract = await getContract(pg, contractId)
    if (!contract) throw new APIError(404, `Contract ${contractId} not found`)
    if (contract.creatorId !== auth.uid) throwErrorIfNotMod(auth)
    if (contract.deleted && !isAdmin(auth))
      throw new APIError(403, 'Deleted markets cannot be edited')

    const isUpdatingHomePageScoreAdjustment =
      homePageScoreAdjustment !== undefined ||
      homePageScoreAdjustmentDays !== undefined

    if (isUpdatingHomePageScoreAdjustment) {
      if (!isAdmin(auth) && !isMod(auth)) {
        throw new APIError(
          403,
          'Only admins or mods can update the home page score adjustment'
        )
      }
      if (homePageScoreAdjustment === undefined) {
        throw new APIError(
          400,
          'Must provide homePageScoreAdjustment when updating the home page score adjustment'
        )
      }
      if (
        homePageScoreAdjustment === null &&
        homePageScoreAdjustmentDays !== undefined
      ) {
        throw new APIError(
          400,
          'Cannot provide homePageScoreAdjustmentDays when clearing the home page score adjustment'
        )
      }
      if (
        homePageScoreAdjustment !== null &&
        homePageScoreAdjustmentDays === undefined
      ) {
        throw new APIError(
          400,
          'Must provide homePageScoreAdjustmentDays when setting the home page score adjustment'
        )
      }
    }

    if (creatorBannedFromBetting !== undefined) {
      // Only the creator or a mod/admin can set this flag
      if (contract.creatorId !== auth.uid && !isAdmin(auth) && !isMod(auth)) {
        throw new APIError(
          403,
          'Only the creator or a moderator can set the creator betting ban'
        )
      }
      // Only a mod/admin can unset it
      if (
        !creatorBannedFromBetting &&
        contract.creatorId === auth.uid &&
        !isAdmin(auth) &&
        !isMod(auth)
      ) {
        throw new APIError(
          403,
          'Only a moderator or admin can reverse the creator betting ban'
        )
      }
    }

    if (contract.isResolved && closeTime !== undefined) {
      throw new APIError(403, 'Cannot update closeTime for resolved contracts')
    }

    if (
      contract.siblingContractId &&
      (description != undefined || question != undefined) &&
      !isAdmin(auth) &&
      contract.creatorId !== auth.uid
    ) {
      throw new APIError(
        403,
        'Only Manifold team or the question creator can update title/description of sweepcash questions'
      )
    }

    const update = removeUndefinedProps({
      question,
      coverImageUrl,
      closeTime,
      visibility,
      unlistedById: visibility === 'unlisted' ? auth.uid : undefined,
      addAnswersMode,
      sort,
      description,
      display,
      creatorBannedFromBetting,
      lastUpdatedTime: Date.now(),
    })
    const dataUpdate = {
      ...update,
      coverImageUrl:
        coverImageUrl === null
          ? FieldVal.delete()
          : update.coverImageUrl || undefined,
    }
    const homePageScoreAdjustmentExpiresAt =
      homePageScoreAdjustment != null && homePageScoreAdjustmentDays != null
        ? Date.now() + homePageScoreAdjustmentDays * DAY_MS
        : null
    if (creatorBannedFromBetting !== undefined || visibility !== undefined) {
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
            [
              contractId,
              homePageScoreAdjustment,
              homePageScoreAdjustmentExpiresAt,
            ]
          )
        }
        if (orders.length) await tx.multi(query)
        tx.afterCommit(() => {
          broadcastUpdatedContract(visibility ?? contract.visibility, {
            id: contractId,
            ...update,
            ...(coverImageUrl === null && { coverImageUrl: null }),
            ...(isUpdatingHomePageScoreAdjustment && {
              homePageScoreAdjustment,
              homePageScoreAdjustmentExpiresAt,
            }),
          } as Partial<Contract> & { id: string })
          broadcastOrders(bets)
        })
      })
    } else {
      await updateContract(pg, contractId, dataUpdate)
      if (isUpdatingHomePageScoreAdjustment) {
        await updateContractNativeColumns(pg, contractId, {
          home_page_score_adjustment: homePageScoreAdjustment,
          home_page_score_adjustment_expires_at:
            homePageScoreAdjustmentExpiresAt,
        })
      }
    }

    log(`updated fields: ${Object.keys(fields).join(', ')}`)

    return {
      result: { success: true },
      continue: async () =>
        updateMarketContinuation(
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
        ),
    }
  })

// Note: the contract data passed, which should not be the new data, is saved to the contract_edits table
export const updateMarketContinuation = async (
  contract: Contract,
  userId: string,
  visibility: string | undefined,
  closeTime: number | undefined,
  addAnswersMode: string | undefined,
  question: string | undefined,
  description: JSONContent | undefined,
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
    description ||
    creatorBannedFromBetting !== undefined
  ) {
    await recordContractEdit(
      contract,
      userId,
      buildArray([
        question && 'question',
        closeTime && 'closeTime',
        visibility && 'visibility',
        description && 'description',
        creatorBannedFromBetting !== undefined && 'creatorBannedFromBetting',
      ])
    )
  }
}
