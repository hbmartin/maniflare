import { uniqBy } from 'lodash'

/** A username's characters and length, as cleanUsername leaves it. */
export const USERNAME_IN_TEXT = /[A-Za-z0-9_]{1,25}/

/** "@traders" mentions everyone who bet or voted in the market, so no Member can take the name. */
export const TRADERS_MENTION = 'traders'

// A name starts the text, or follows a space or an opening bracket or quote, so
// the "@example" in bob@example.com isn't one. It ends where a username must.
// The composer highlights names by the same rule (mentions-textarea).
const MENTION = new RegExp(
  `(?<=^|[\\s\\p{Ps}\\p{Pi}"'])@(${USERNAME_IN_TEXT.source})(?![\\p{L}\\p{M}\\p{N}\\p{Pc}\\p{Join_Control}])`,
  'gu'
)

export type MentionInText = {
  /** Where the "@" is. */
  index: number
  /** Without the "@", as it was typed. */
  username: string
}

/**
 * The "@name"s in `text`, whether or not a Member has the name. Once it's saved,
 * a comment's or market's `mentions` says which do.
 */
export const findMentions = (text: string): MentionInText[] =>
  Array.from(text.matchAll(MENTION), (match) => ({ index: match.index, username: match[1] }))

/** The names `text` mentions, once each whatever their case. */
export const mentionedUsernames = (text: string) =>
  uniqBy(
    findMentions(text).map((mention) => mention.username),
    (username) => username.toLowerCase()
  )

/** The names `newText` mentions and `oldText` doesn't, whatever their case. */
export const addedMentions = (oldText: string, newText: string) => {
  const before = new Set(mentionedUsernames(oldText).map((username) => username.toLowerCase()))
  return mentionedUsernames(newText).filter((username) => !before.has(username.toLowerCase()))
}
