export type ContractCardView = {
  slug: string
  contractId: string
  creatorId: string
  isPromoted?: boolean
  feedId?: number
  // Following attributes added by saveUserEvent
  name: 'view market card'
  timestamp: number
}

export type CommentView = {
  contractId: string
  commentId: string
  // Following attributes added by saveUserEvent
  name: 'view comment'
  timestamp: number
}

export type ShareEvent = {
  type: 'copy sharing link'
  url: string
  timestamp: number
  name: ShareEventName
}

export const MANALINK_COPY_EVENT = 'copy manalink'

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const ShareEventNames = [
  'copy market link',
  'copy creator market link',
  'copy dream link',
  'copy group link',
  MANALINK_COPY_EVENT,
  'copy ad link',
  'copy styles link',
  'copy comment link',
] as const

export type ShareEventName = (typeof ShareEventNames)[number]
