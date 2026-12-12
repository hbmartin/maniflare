import { apiCall, callApi } from 'client-common/lib/api'
import { APIParams, APIPath } from 'common/api/schema'
import { APIError, getApiUrl } from 'common/api/utils'
import { BaseApiCallOptions } from 'common/util/api'
import { Bet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { Group } from 'common/group'
import { isSigningOut } from 'web/lib/auth/signing-out'
export { APIError } from 'common/api/utils'

/**
 * `request`, except that once this page is signing out, a 401 leaves it
 * pending instead of rejecting: the page is on its way to sign-in, and the
 * component that asked has nothing to show or report.
 */
export function untilSignedOut<T>(request: Promise<T>): Promise<T> {
  return request.catch((error: unknown) => {
    if (isSigningOut() && error instanceof APIError && error.code === 401)
      return new Promise<T>(() => {})
    throw error
  })
}

export async function call(
  url: string,
  method: 'POST' | 'GET',
  params?: any
) {
  return untilSignedOut(callApi(url, method, params))
}
export async function api<P extends APIPath>(
  path: P,
  params: APIParams<P> = {},
  options?: BaseApiCallOptions
) {
  return untilSignedOut(apiCall(path, params, options))
}

// helper function for the old apis so we don't have to migrate them
function curriedAPI<P extends APIPath>(path: P) {
  return (params: APIParams<P>) => api(path, params)
}

export function claimManalink(params: any) {
  return call(getApiUrl('claimmanalink'), 'POST', params)
}

export function createGroup(params: any) {
  return call(getApiUrl('creategroup'), 'POST', params)
}

export function updateGroup(params: { id: string } & Partial<Group>) {
  return call(getApiUrl('updategroup'), 'POST', params)
}

export function getUserIsFollowingTopic(params: { groupSlug: string }) {
  return call(getApiUrl('getuserisgroupmember'), 'POST', params)
}

export function completeQuest(params: any) {
  return call(getApiUrl('completequest'), 'POST', params)
}

export const searchContracts = curriedAPI('search-markets-full')

export function deleteMarket(params: { contractId: string }) {
  return call(getApiUrl('delete-market'), 'POST', params) as Promise<{
    status: 'success'
  }>
}

export function followTopic(params: { groupId: string }) {
  return call(getApiUrl('follow-topic'), 'POST', params)
}

export const searchGroups = curriedAPI('search-groups')

export function leagueActivity(params: { season: number; cohort: string }) {
  return call(getApiUrl('league-activity'), 'POST', params) as Promise<{
    bets: Bet[]
    comments: ContractComment[]
    contracts: Contract[]
  }>
}

export function cancelBounty(params: { contractId: string }) {
  return call(getApiUrl('cancel-bounty'), 'POST', params)
}

export function searchGiphy(params: { term: string; limit: number }) {
  return call(getApiUrl('searchgiphy'), 'POST', params)
}

export function leaveReview(params: any) {
  return call(getApiUrl('leave-review'), 'POST', params)
}

export function castPollVote(
  params:
    | { contractId: string; voteId: string }
    | { contractId: string; voteIds: string[] }
    | { contractId: string; rankedVoteIds: string[] }
) {
  return call(getApiUrl('cast-poll-vote'), 'POST', params)
}

export function followUser(userId: string) {
  return call(getApiUrl('follow-user'), 'POST', { userId, follow: true })
}

export function unfollowUser(userId: string) {
  return call(getApiUrl('follow-user'), 'POST', { userId, follow: false })
}

export const updateMarket = curriedAPI('market/:contractId/update')

export const updateUser = curriedAPI('me/update')

export function banUser(params: {
  userId: string
  unban?: boolean
  unbanTime?: number
  // New granular ban fields
  bans?: {
    posting?: boolean
    marketControl?: boolean
    trading?: boolean
    purchase?: boolean
  }
  unbanTimes?: {
    posting?: number
    marketControl?: number
    trading?: number
    purchase?: number
  }
  reason?: string
  modAlert?: {
    message: string
  }
}) {
  return call(getApiUrl('ban-user'), 'POST', params)
}

export function dismissModAlert() {
  return call(getApiUrl('dismiss-mod-alert'), 'POST', {})
}
export function editAnswerCpmm(params: {
  answerId: string
  text?: string
  color?: string
  contractId: string
}) {
  return call(getApiUrl('edit-answer-cpmm'), 'POST', params)
}

export function createChartAnnotation(params: {
  eventTime: number
  contractId: string
  text?: string
  commentId?: string
  thumbnailUrl?: string
  externalUrl?: string
  answerId?: string
  probChange?: number
}) {
  return call(getApiUrl('create-chart-annotation'), 'POST', params)
}

export function deleteChartAnnotation(params: { id: number }) {
  return call(getApiUrl('delete-chart-annotation'), 'POST', params)
}

