// Where composers keep their drafts. Apart from the composer, so a page can
// look for a draft without loading the composer's code.

// A new prefix: drafts saved by the old editor were rich text.
export const draftKey = (key: string) => `plain-text ${key}`

/**
 * The `key` of a Market's comment composer, or of a reply's: the shape its
 * drafts were already saved under, so they still open.
 */
export const commentKey = (contractId: string, parentCommentId?: string) =>
  `comment ${contractId}comment ${parentCommentId ?? ''}`

/** Where the draft of a Market's top-level comment is kept. */
export const commentDraftKey = (contractId: string) => draftKey(commentKey(contractId))
