// A cookie listing the Members who have done something once in this browser,
// such as dismissing a note. It's a cookie, not local storage, so the server
// renders the page as it will stay: nothing moves when the page hydrates.
const YEAR_SECONDS = 365 * 24 * 60 * 60

export function memberListCookie(name: string) {
  /** The Members the cookie lists, from a Cookie header or document.cookie. */
  const ids = (cookieHeader: string | undefined) => {
    const match = cookieHeader?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
    return match ? match[1].split('.').filter(Boolean) : []
  }
  return {
    ids,
    has: (cookieHeader: string | undefined, userId: string) => ids(cookieHeader).includes(userId),
    /** Add the Member, in this browser. */
    add: (userId: string) => write([...ids(document.cookie), userId]),
    /** Take the Member out, in this browser. */
    remove: (userId: string) => write(ids(document.cookie).filter((id) => id !== userId)),
  }

  function write(listed: string[]) {
    // Ids are letters and digits; anything else in the cookie is dropped.
    const kept = listed.filter((id) => /^[A-Za-z0-9]+$/.test(id))
    const value = [...new Set(kept)].slice(-10).join('.')
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${name}=${value}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax${secure}`
  }
}
