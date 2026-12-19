import { uniqBy } from 'lodash'
import type { SetStateAction } from 'react'

import type { Answer } from 'common/answer'
import { mergeAnswerUpdate } from 'common/api/answer-resolution'
import type { ServerMessage } from 'common/api/websockets'
import { type Contract, isMultiCpmmMechanism } from 'common/contract'
import { answersReadAt, isInMarketRead, mergeContractUpdate } from 'common/util/contract-update'
import { useApiSubscription } from './use-api-subscription'

type ContractReference = Pick<Contract, 'id'> & { mechanism?: Contract['mechanism'] }

export function contractUpdateTopics(contract: ContractReference) {
  const topic = `contract/${contract.id}`
  return contract.mechanism && isMultiCpmmMechanism(contract.mechanism)
    ? [topic, `${topic}/new-answer`, `${topic}/updated-answers`]
    : [topic]
}

export function applyContractBroadcast<C extends Pick<Contract, 'id'>>(
  contract: C,
  { topic, data }: ServerMessage<'broadcast'>
): C {
  // A write the read the page holds already includes: applied again over a
  // newer one, it would show what has changed since. The market's revisions
  // stay the read's, so every broadcast of a later write applies. An answer's
  // broadcast goes by the revision the market's answers were read at, from
  // their table or into the stored copy a market from a list holds.
  const held = contract as Partial<Contract>
  if (topic === `contract/${contract.id}`) {
    if (isInMarketRead(held, data.revision)) return contract
    return mergeContractUpdate(contract, data.contract as C)
  }
  if (isInMarketRead({ revision: answersReadAt(held) }, data.revision)) return contract
  if (topic.endsWith('/new-answer')) {
    return {
      ...contract,
      answers: uniqBy(
        [...('answers' in contract ? (contract.answers as Answer[]) : []), data.answer as Answer],
        'id'
      ),
    }
  }
  if (!('answers' in contract)) return contract
  const updates = data.answers as (Partial<Answer> & { id: string })[]
  return {
    ...contract,
    answers: (contract.answers as Answer[]).map((answer) => {
      const update = updates.find((candidate) => candidate.id === answer.id)
      return update ? mergeAnswerUpdate(answer, update) : answer
    }),
  }
}

export const useContractUpdates = <C extends ContractReference>(
  initial: C,
  setContract: (value: SetStateAction<C>) => void,
  options?: {
    // Called once the market's topics are followed, and again after a lost
    // connection is back, as what was sent while it was down is missed.
    onFollowing?: () => void
    // Called with each update, as it is applied.
    onHeard?: (message: ServerMessage<'broadcast'>) => void
  }
) => {
  useApiSubscription({
    topics: contractUpdateTopics(initial),
    onBroadcast: (message) => {
      setContract((contract) => applyContractBroadcast(contract, message))
      options?.onHeard?.(message)
    },
    onAcknowledged: options?.onFollowing,
  })
}
