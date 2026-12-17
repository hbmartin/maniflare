import { memberListCookie } from 'web/lib/member-list-cookie'

// Dismissing Get started is kept in a cookie, so the server knows to leave it
// out and Home doesn't move once it hydrates.
const dismissed = memberListCookie('maniflare-get-started-dismissed')

/** Whether this Member dismissed Get started, from a Cookie header. */
export const readGetStartedDismissed = dismissed.has

/** Remember in this browser that the Member dismissed Get started. */
export const writeGetStartedDismissed = dismissed.add
