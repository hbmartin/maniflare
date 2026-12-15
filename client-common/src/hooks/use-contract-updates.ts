import { uniqBy } from 'lodash'
import type { SetStateAction } from 'react'

import type { Answer } from 'common/answer'
import type { ServerMessage } from 'common/api/websockets'
import { type Contract, isMultiCpmmMechanism } from 'common/contract'
import { mergeContractUpdate } from 'common/util/contract-update'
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
  if (topic === `contract/${contract.id}`) return mergeContractUpdate(contract, data.contract as C)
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
      if (!update) return answer
      return {
        ...answer,
        ...update,
        ...('resolution' in update ? { resolution: update.resolution ?? undefined } : {}),
        ...('resolutionTime' in update
          ? { resolutionTime: update.resolutionTime ?? undefined }
          : {}),
        ...('resolutionProbability' in update
          ? { resolutionProbability: update.resolutionProbability ?? undefined }
          : {}),
        ...('resolverId' in update ? { resolverId: update.resolverId ?? undefined } : {}),
      }
    }),
  }
}

export const useContractUpdates = <C extends ContractReference>(
  initial: C,
  setContract: (value: SetStateAction<C>) => void
) => {
  useApiSubscription({
    topics: contractUpdateTopics(initial),
    onBroadcast: (message) => setContract((contract) => applyContractBroadcast(contract, message)),
  })
}
