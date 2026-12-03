import { Contract } from 'common/contract'
import { instanceUrl } from 'common/instance-origin'

export const getShareUrl = (contract: Contract, username: string | undefined) =>
  instanceUrl(
    `/${contract.creatorUsername}/${contract.slug}${
      username ? referralQuery(username) : ''
    }`
  )

export const getTopicShareUrl = (
  groupSlug: string,
  username: string | undefined
) =>
  instanceUrl(`/topic/${groupSlug}${username ? referralQuery(username) : ''}`)

export const referralQuery = (username: string) => {
  try {
    return '?r=' + btoa(username).replace(/=/g, '')
  } catch {
    return '?referrer=' + username
  }
}
