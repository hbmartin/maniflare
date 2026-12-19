import { Answer } from 'common/answer'
import { withWholeResolution } from 'common/api/answer-resolution'
import { Bet, LimitBet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { Contract, Visibility } from 'common/contract'
import { ContractMetric } from 'common/contract-metric'
import { ChartAnnotation } from 'common/chart-annotation'
import { User } from 'common/user'
import { groupBy } from 'lodash'
import { broadcast, broadcastMulti } from './broadcast'
import { tryGetContext } from 'shared/runtime/context'
import { getDb } from 'shared/runtime/db'
import { log } from 'shared/monitoring/log'

export function broadcastUpdatedPrivateUser(userId: string) {
  // don't send private user info because it's private and anyone can listen
  broadcast(`private-user/${userId}`, {})
}

export function broadcastUpdatedUser(user: Partial<User> & { id: string }) {
  broadcast(`user/${user.id}`, { user })
}

export function broadcastNewBets(contractId: string, visibility: Visibility, bets: Bet[]) {
  const payload = { bets }
  broadcastMulti([`contract/${contractId}/new-bet`], payload)

  if (visibility === 'public') {
    broadcastMulti(['global', 'global/new-bet'], payload)
  }

  const newOrders = bets.filter((b) => b.limitProb && !b.isFilled) as LimitBet[]
  broadcastOrders(newOrders)
}

export function broadcastOrders(bets: LimitBet[]) {
  if (bets.length === 0) return
  const byMarket = groupBy(bets, 'contractId')
  for (const [contractId, marketBets] of Object.entries(byMarket))
    broadcast(`contract/${contractId}/orders`, { bets: marketBets })

  const ctx = tryGetContext()
  if (!ctx) return
  ctx.waitUntil(
    getDb()
      .manyOrNone<{ id: string; visibility: Visibility }>(
        'select id, visibility from contracts where id in ($1:list)',
        [Object.keys(byMarket)]
      )
      .then((markets) => {
        for (const market of markets) {
          for (const [uid, userBets] of Object.entries(groupBy(byMarket[market.id], 'userId'))) {
            const topic =
              market.visibility === 'public' ? `user/${uid}/orders` : `user-unlisted-orders/${uid}`
            broadcast(topic, { bets: userBets })
          }
        }
      })
      .catch((err) => log.error('Could not publish user order updates', { err }))
  )
}

export function broadcastUpdatedMetrics(metrics: Omit<ContractMetric, 'id'>[]) {
  if (metrics.length === 0) return
  const { contractId } = metrics[0]
  const metricsByUser = groupBy(metrics, (m) => m.userId)
  for (const userMetrics of Object.values(metricsByUser)) {
    broadcast(`contract/${contractId}/user-metrics/${userMetrics[0].userId}`, {
      metrics: userMetrics,
    })
  }
}

export function broadcastNewComment(
  contractId: string,
  visibility: Visibility,
  creator: User,
  comment: ContractComment
) {
  const payload = { creator, comment }
  const topics = [`contract/${contractId}/new-comment`]
  if (visibility === 'public') {
    topics.push('global', 'global/new-comment')
  }
  broadcastMulti(topics, payload)
}
export function broadcastNewContract(contract: Contract, creator: User) {
  const payload = { contract, creator }
  if (contract.visibility === 'public') {
    broadcastMulti(['global', 'global/new-contract'], payload)
  }
}

export function broadcastNewSubsidy(contractId: string, visibility: Visibility, amount: number) {
  const payload = { amount }
  const topics = [`contract/${contractId}/new-subsidy`]
  if (visibility === 'public') {
    topics.push('global', 'global/new-subsidy')
  }
  broadcastMulti(topics, payload)
}

// A market's topics carry its revision (Contract.revision) when the write
// they announce advanced it, as each one in the write coordinator does, so a
// page drops one that a read it holds already includes. A write outside the
// coordinator passes undefined: its update always applies.

export function broadcastUpdatedContract(
  visibility: Visibility,
  contract: Partial<Contract> & { id: string },
  revision: number | undefined
) {
  // The revision goes beside the update, never in it: a page's market keeps
  // the revision of the read it holds.
  const { revision: _held, ...update } = contract
  const payload = { contract: update, revision, broadcastTime: Date.now() }
  const topics = [`contract/${contract.id}`]
  if (visibility === 'public') {
    topics.push('global', 'global/updated-contract')
  }
  broadcastMulti(topics, payload)
}

export function broadcastNewAnswer(answer: Answer, revision: number | undefined) {
  const payload = { answer, revision }
  const topics = [`contract/${answer.contractId}/new-answer`]
  // TODO: broadcast to global. we don't do this rn cuz too lazy get contract visibility to filter out unlisted
  broadcastMulti(topics, payload)
}

export function broadcastUpdatedAnswers(
  contractId: string,
  answers: (Partial<Answer> & { id: string })[],
  revision: number | undefined
) {
  if (answers.length === 0) return

  // An answer read whole, as after an edit, carries its revision and leaves
  // out a resolution since cleared: say it's cleared.
  const updates = answers.map(withWholeResolution)
  broadcast(`contract/${contractId}/updated-answers`, {
    answers: updates,
    revision,
    broadcastTime: Date.now(),
  })
  for (const a of updates) {
    broadcast(`answer/${a.id}/update`, { answer: a })
  }
}

export function broadcastNewChartAnnotation(contractId: string, annotation: ChartAnnotation) {
  broadcast(`contract/${contractId}/chart-annotation`, { annotation })
}

export function broadcastNotificationsRead(userId: string, notificationIds: string[]) {
  broadcast(`user-notification-status/${userId}`, {
    type: 'marked_as_read',
    notificationIds,
  })
}
export function broadcastNotificationsSeen(userId: string, notificationIds: string[]) {
  broadcast(`user-notification-status/${userId}`, {
    type: 'marked_as_seen',
    notificationIds,
  })
}
export function broadcastAllNotificationsRead(userId: string, since: number) {
  broadcast(`user-notification-status/${userId}`, {
    type: 'marked_as_seen',
    since,
  })
}
