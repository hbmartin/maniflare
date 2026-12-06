// Turning a search term into FTS5 queries (see migrations/0002_fts.sql) and
// LIKE patterns.

// Postgres's english stopwords, which its full-text search left out of both
// the indexed text and the query. FTS5 indexes every word, so the tiers that
// ignored stopwords drop them from the query instead.
// prettier-ignore
const STOPWORDS = [
  'i', 'me', 'my', 'myself', 'we', 'our', 'ours', 'ourselves', 'you', 'your',
  'yours', 'yourself', 'yourselves', 'he', 'him', 'his', 'himself', 'she',
  'her', 'hers', 'herself', 'it', 'its', 'itself', 'they', 'them', 'their',
  'theirs', 'themselves', 'what', 'which', 'who', 'whom', 'this', 'that',
  'these', 'those', 'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing', 'a', 'an',
  'the', 'and', 'but', 'if', 'or', 'because', 'as', 'until', 'while', 'of',
  'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into',
  'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from',
  'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
  'further', 'then', 'once', 'here', 'there', 'when', 'where', 'why', 'how',
  'all', 'any', 'both', 'each', 'few', 'more', 'most', 'other', 'some',
  'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too',
  'very', 's', 't', 'can', 'will', 'just', 'don', 'should', 'now',
]
const isStopword: Record<string, true> = Object.fromEntries(
  STOPWORDS.map((w) => [w, true])
)

/**
 * The words of a search term, lowercased. Whitespace and ASCII punctuation
 * separate them, so no word holds a quote or other FTS5 syntax.
 */
export const searchWords = (term: string) =>
  term
    .toLowerCase()
    .split(/[\s!-/:-@[-`{-~]+/)
    .filter((w) => w.length > 0)

export const withoutStopwords = (words: string[]) =>
  words.filter((w) => !isStopword[w])

/**
 * An FTS5 query matching rows that have every word, the last also as the
 * start of a word when `prefix` is set (search-as-you-type), in one column
 * if given. Each word is a quoted string, so it is never read as an operator.
 * Empty when there are no words: such a query would match nothing.
 */
export const ftsQuery = (
  words: string[],
  opts: { prefix?: boolean; column?: string } = {}
) => {
  if (words.length === 0) return ''
  const last = words.length - 1
  const phrases = words
    .map((w, i) => `"${w}"${opts.prefix && i === last ? '*' : ''}`)
    .join(' ')
  return opts.column ? `${opts.column} : (${phrases})` : phrases
}

/** A LIKE pattern, for `like $1 escape '\'`, matching text containing `term`. */
export const likeContains = (term: string) => likePattern(term, '%', '%')

/** A LIKE pattern, for `like $1 escape '\'`, matching text starting with `term`. */
export const likeStartsWith = (term: string) => likePattern(term, '', '%')

// D1 refuses a LIKE pattern over 50 bytes ("LIKE or GLOB pattern too
// complex"). A longer term is cut to fit, whole characters at a time: the
// pattern of its start matches all the term's would, and a little more.
const MAX_LIKE_BYTES = 50
const utf8Bytes = (s: string) => new TextEncoder().encode(s).length

function likePattern(term: string, before: string, after: string) {
  const chars = Array.from(term.trim())
  const make = () => before + escapeLike(chars.join('')) + after
  let pattern = make()
  while (utf8Bytes(pattern) > MAX_LIKE_BYTES) {
    chars.pop()
    pattern = make()
  }
  return pattern
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)
