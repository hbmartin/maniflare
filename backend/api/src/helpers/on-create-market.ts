import { JSONContent } from '@tiptap/core'
import { getUser } from 'shared/utils'
import { Contract } from 'common/contract'
import { parseMentions, richTextToString } from 'common/util/parse'
import { completeMarketCreationQuests } from 'shared/complete-quest-internal'
import { createNewContractNotification } from 'shared/notifications/create-new-contract-notif'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { isContractNonPredictive } from 'shared/supabase/contracts'
import { addGroupToContract } from 'shared/update-group-contracts-internal'
import { UNRANKED_GROUP_ID } from 'common/supabase/groups'
import { HOUSE_LIQUIDITY_PROVIDER_ID } from 'common/antes'
import { followContractInternal } from 'api/follow-contract'

export const onCreateMarket = async (contract: Contract) => {
  const { creatorId } = contract
  const eventId = contract.id + '-on-create'
  const contractCreator = await getUser(creatorId)
  if (!contractCreator) throw new Error('Could not find contract creator')

  await completeMarketCreationQuests(contractCreator, contract)
  const desc = contract.description as JSONContent
  const mentioned = parseMentions(desc)
  const pg = createSupabaseDirectClient()
  await followContractInternal(pg, contract.id, true, contractCreator.id)

  await createNewContractNotification(
    contractCreator,
    contract,
    eventId,
    richTextToString(desc),
    mentioned
  )
  if (isContractNonPredictive(contract)) {
    await addGroupToContract(
      pg,
      contract,
      {
        id: UNRANKED_GROUP_ID,
        slug: 'nonpredictive',
      },
      HOUSE_LIQUIDITY_PROVIDER_ID
    )
  }
}
