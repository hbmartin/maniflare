import { memberListCookie } from 'web/lib/member-list-cookie'

// What a Member chose on Home, kept in cookies so the server renders Home as
// they left it and nothing moves once it hydrates. Each browser keeps its own.
const getStartedDismissed = memberListCookie('maniflare-get-started-dismissed')
const getStartedFolded = memberListCookie('maniflare-get-started-folded')
const getStartedOpen = memberListCookie('maniflare-get-started-open')

export type HomeChoices = {
  /** Get started is gone for good. */
  getStartedDismissed?: boolean
  /**
   * Get started shows as one row (true) or open (false), as the Member chose.
   * Unset, it's folded on a phone and open on wider screens.
   */
  getStartedFolded?: boolean
}

/** The Member's choices in this browser, from a Cookie header. */
export function readHomeChoices(cookieHeader: string | undefined, userId: string): HomeChoices {
  return {
    ...(getStartedDismissed.has(cookieHeader, userId) && { getStartedDismissed: true }),
    ...(getStartedFolded.has(cookieHeader, userId)
      ? { getStartedFolded: true }
      : getStartedOpen.has(cookieHeader, userId) && { getStartedFolded: false }),
  }
}

export const writeGetStartedDismissed = (userId: string) => getStartedDismissed.add(userId)

export function writeGetStartedFolded(userId: string, folded: boolean) {
  if (folded) {
    getStartedFolded.add(userId)
    getStartedOpen.remove(userId)
  } else {
    getStartedOpen.add(userId)
    getStartedFolded.remove(userId)
  }
}
