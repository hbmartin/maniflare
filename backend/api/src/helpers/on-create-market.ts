import { getUser } from 'shared/utils'
import { Contract } from 'common/contract'
import { mentionedUsernames } from 'common/util/mentions'
import { completeMarketCreationQuests } from 'shared/complete-quest-internal'
import { getMentionRecipients, type MentionedMember } from 'shared/mentions'
import { createNewContractNotification } from 'shared/notifications/create-new-contract-notif'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { isContractNonPredictive } from 'shared/supabase/contracts'
import { addGroupToContract } from 'shared/update-group-contracts-internal'
import { UNRANKED_GROUP_ID } from 'common/group'
import { HOUSE_LIQUIDITY_PROVIDER_ID } from 'common/antes'
import { followContractInternal } from 'api/follow-contract'

export const onCreateMarket = async (contract: Contract, mentionedMembers: MentionedMember[]) => {
  const { creatorId } = contract
  const eventId = contract.id + '-on-create'
  const contractCreator = await getUser(creatorId)
  if (!contractCreator) throw new Error('Could not find contract creator')

  await completeMarketCreationQuests(contractCreator, contract)
  const pg = createSupabaseDirectClient()
  await followContractInternal(pg, contract.id, true, contractCreator.id)

  await createNewContractNotification(
    contractCreator,
    contract,
    eventId,
    getMentionRecipients(mentionedUsernames(contract.description), mentionedMembers).memberIds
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
