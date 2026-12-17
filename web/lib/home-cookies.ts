import { memberListCookie } from 'web/lib/member-list-cookie'

// What a Member chose on Home, kept in cookies so the server renders Home as
// they left it and nothing moves once it hydrates. Each browser keeps its own.
const getStartedDismissed = memberListCookie('maniflare-get-started-dismissed')
const getStartedFolded = memberListCookie('maniflare-get-started-folded')
const needsYouOpen = memberListCookie('maniflare-needs-you-open')

export type HomeChoices = {
  /** Get started is gone for good. */
  getStartedDismissed?: boolean
  /** Get started shows as one row. */
  getStartedFolded?: boolean
  /** Needs you shows every row, not just the first two. */
  needsYouOpen?: boolean
}

/** The Member's choices in this browser, from a Cookie header. */
export function readHomeChoices(cookieHeader: string | undefined, userId: string): HomeChoices {
  return {
    ...(getStartedDismissed.has(cookieHeader, userId) && { getStartedDismissed: true }),
    ...(getStartedFolded.has(cookieHeader, userId) && { getStartedFolded: true }),
    ...(needsYouOpen.has(cookieHeader, userId) && { needsYouOpen: true }),
  }
}

export const writeGetStartedDismissed = (userId: string) => getStartedDismissed.add(userId)

export const writeGetStartedFolded = (userId: string, folded: boolean) =>
  folded ? getStartedFolded.add(userId) : getStartedFolded.remove(userId)

export const writeNeedsYouOpen = (userId: string, open: boolean) =>
  open ? needsYouOpen.add(userId) : needsYouOpen.remove(userId)
