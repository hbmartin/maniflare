/** A profile's tabs, in order; ?tab= names one. The first is the default. */
export const PROFILE_TABS = ['markets', 'bets', 'comments', 'achievements'] as const
type ProfileTab = (typeof PROFILE_TABS)[number]

// Older names for tabs that stayed.
const RENAMED: Record<string, ProfileTab> = {
  questions: 'markets',
  trades: 'bets',
}

// Tabs that left profiles, and the page each moved to. They were only ever
// the Member's own, so anyone else's profile opens on its first tab.
const MOVED: Record<string, string> = {
  summary: '/me/bets',
  'balance-changes': '/me/bets?tab=history',
  payments: '/send-mana',
  transfers: '/send-mana',
  account: '/settings',
  settings: '/settings',
  'account settings': '/settings',
  'edit profile': '/settings',
}

/**
 * Where a profile's ?tab= value leads, in any case: one of its tabs (`tab`,
 * undefined for the first), or, for a tab that moved off profiles, the page
 * it moved to when it's the Member's own (`own`). A value it doesn't know,
 * such as `block` (which opens the Block dialog), is left for the page.
 */
export function profileTabTarget(
  value: string | undefined,
  own: boolean
): { tab: ProfileTab | undefined } | { path: string } | { keep: true } {
  const name = value?.trim().toLowerCase() ?? ''
  if (!name) return { tab: undefined }
  const tab = PROFILE_TABS.find((t) => t === name) ?? RENAMED[name]
  if (tab) return { tab }
  const moved = MOVED[name]
  if (moved) return own ? { path: moved } : { tab: undefined }
  return { keep: true }
}

/**
 * Where an old Receive mana QR code leads, /<username>?tab=payments&a=10:
 * whoever scans it sends that Member mana, so Send mana opens filled in.
 */
export function sendManaPath(
  username: string,
  query: Record<string, string | string[] | undefined>
) {
  const params = new URLSearchParams({ to: username })
  for (const key of ['a', 'msg']) {
    const value = query[key]
    if (typeof value === 'string') params.set(key, value)
  }
  return '/send-mana?' + params.toString()
}

/** Whether a ?tab= value needs the viewer to know where it leads. */
export const isMovedProfileTab = (value: string | undefined) =>
  !!value && value.trim().toLowerCase() in MOVED

/**
 * The query string of a profile URL with `tab` set (or dropped), keeping the
 * rest of `query` but not Next's own keys.
 */
export function profileQuery(
  query: Record<string, string | string[] | undefined>,
  tab: string | undefined
) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (key === 'username' || key === '__nextDataReq' || key === 'tab' || value === undefined)
      continue
    for (const v of Array.isArray(value) ? value : [value]) params.append(key, v)
  }
  if (tab) params.set('tab', tab)
  const text = params.toString()
  return text ? '?' + text : ''
}
