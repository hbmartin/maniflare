import { APIError, APIHandler } from 'api/helpers/endpoint'
import {
  log,
  getContractSupabase,
  getUser,
} from 'shared/utils'
import { throwErrorIfNotMod } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getComment } from 'shared/supabase/contract-comments'
import { richTextToString } from 'common/util/parse'
import { broadcastNewChartAnnotation } from 'shared/websockets/helpers'

export const createchartannotation: APIHandler<
  'create-chart-annotation'
> = async (props, auth) => {
  const {
    contractId,
    text: passedText,
    commentId,
    externalUrl,
    thumbnailUrl: passedThumbnailUrl,
    eventTime,
    answerId,
    probChange,
  } = props

  const contract = await getContractSupabase(contractId)
  if (!contract) throw new APIError(404, `Contract ${contractId} not found`)
  if (contract.creatorId !== auth.uid) await throwErrorIfNotMod(auth)

  const creator = await getUser(auth.uid)
  if (!creator) throw new APIError(404, 'Your account was not found')
  const pg = createSupabaseDirectClient()

  const comment = commentId ? await getComment(pg, commentId) : null

  const text = passedText
    ? passedText.trim()
    : comment
    ? richTextToString(comment.content)
    : null

  const thumbnailUrl =
    !passedThumbnailUrl && text ? creator.avatarUrl : passedThumbnailUrl
  log('Received chart annotation', {
    contractId,
    text,
    commentId,
    externalUrl,
    thumbnailUrl,
    eventTime,
    answerId,
    probChange,
  })

  const res = await pg.one(
    `
    insert into chart_annotations
        (contract_id, event_time, text, comment_id, external_url, thumbnail_url,
         creator_id, creator_name, creator_username, creator_avatar_url, answer_id,
         user_id, prob_change
         )
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
    returning *
        `,
    [
      contractId,
      eventTime,
      text,
      commentId,
      externalUrl,
      thumbnailUrl,
      creator.id,
      creator.name,
      creator.username,
      creator.avatarUrl,
      answerId,
      comment?.userId ?? null,
      probChange ?? null,
    ]
  )

  broadcastNewChartAnnotation(contractId, res)

  return { success: true, id: Number(res.id) }
}
