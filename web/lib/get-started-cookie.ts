// Dismissing Get started is kept in a cookie, not local storage, so the
// server knows to leave it out and Home doesn't move once it hydrates. The
// cookie lists the Members who dismissed it in this browser.
const COOKIE = 'maniflare-get-started-dismissed'
const YEAR_SECONDS = 365 * 24 * 60 * 60

const dismissedIds = (cookieHeader: string | undefined) => {
  const match = cookieHeader?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`))
  return match ? match[1].split('.').filter(Boolean) : []
}

/** Whether this Member dismissed Get started, from a Cookie header. */
export const readGetStartedDismissed = (cookieHeader: string | undefined, userId: string) =>
  dismissedIds(cookieHeader).includes(userId)

/** Remember in this browser that the Member dismissed Get started. */
export function writeGetStartedDismissed(userId: string) {
  // Ids are letters and digits; anything else in the cookie is dropped.
  const ids = [...dismissedIds(document.cookie), userId].filter((id) => /^[A-Za-z0-9]+$/.test(id))
  const value = [...new Set(ids)].slice(-10).join('.')
  const secure = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${COOKIE}=${value}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax${secure}`
}
