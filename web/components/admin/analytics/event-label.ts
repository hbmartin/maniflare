// What Admin → Analytics calls an event. track() names are written by
// whoever added them ('view admin page', 'Watch Market',
// 'toggle-hide-api-trades-filter', 'bet'); this reads them as plain
// sentences in the glossary's words. The raw name stays beside it, for
// queries against Analytics Engine.

const KNOWN: Record<string, string> = {
  bet: 'Placed a bet',
  'bet intent': 'Opened a bet form',
  'sell shares': 'Sold shares',
  'create market v2': 'Created a market',
  'resolve market': 'Resolved a market',
  'unresolve market': 'Unresolved a market',
  'add liquidity': 'Added liquidity',
  'remove liquidity': 'Withdrew liquidity',
  'view market': 'Opened a market',
  'view market card': 'Saw a market card',
  'view comment thread': 'Opened a comment thread',
  'watch market': 'Followed a market',
  'unwatch market': 'Stopped following a market',
  'join group': 'Followed a topic',
  'leave group': 'Stopped following a topic',
  'notification clicked': 'Opened a notification',
  'sign in to comment': 'Signed in to comment',
  'copy manalink': 'Copied a Manalink',
  'view 404': 'Reached a missing page',
  'view 500': 'Reached an error page',
  'view home': 'Opened Home',
  'view my bets': 'Opened My bets',
  'view how it works': 'Opened How it works',
  'view managrams page': 'Opened Send mana',
  'view notifications page': 'Opened Inbox',
  'grant mana': 'Granted mana',
  'set user role': 'Changed a member’s role',
  'deactivate user': 'Deactivated a member',
  'reactivate user': 'Reactivated a member',
}

// Words the glossary replaces, whole words only.
const WORDS: [RegExp, string][] = [
  [/\bcontracts?\b/g, 'market'],
  [/\bgroups?\b/g, 'topic'],
  [/\busers?\b/g, 'member'],
  [/\btrades\b/g, 'bets'],
  [/\btrade\b/g, 'bet'],
  [/\bmanagrams?\b/g, 'transfer'],
  [/\bsubsid(y|ies)\b/g, 'liquidity'],
  [/\bv\d+\b/g, ''],
]

/** An event's name as a sentence: "Opened a market", "Opened admin page". */
export function readableEventName(name: string) {
  const plain = name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
  if (!plain) return name
  const known = KNOWN[plain]
  if (known) return known
  let words = plain
  for (const [pattern, word] of WORDS) words = words.replace(pattern, word)
  words = words.replace(/\s+/g, ' ').trim()
  // Page views: "view admin page" → "Opened admin page".
  if (words.startsWith('view ')) words = `opened ${words.slice('view '.length)}`
  return words.charAt(0).toUpperCase() + words.slice(1)
}
