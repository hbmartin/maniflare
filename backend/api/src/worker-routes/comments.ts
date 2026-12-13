import { createComment } from '../create-comment'
import { editComment } from '../edit-comment'
import { getContractCommentThread, getContractCommentThreads } from '../get-comment-threads'
import { getComments, getUserComments } from '../get-comments'
import { getReactions } from '../get-reactions'
import { hideComment } from '../hide-comment'
import { leaveReview } from '../leave-review'
import { pinComment } from '../pin-comment'
import { addOrRemoveReaction } from '../reaction'
import { recordCommentView } from '../record-comment-view'
import {
  getCommentById,
  getCommentCount,
  getCommentEdits,
  getPinnedComments,
} from '../comment-details'
import { getMyReview, getUserRating, getUserReviews } from '../reviews'
import type { Handlers } from './types'

// Comments on Markets, their threads and moderation, reviews, and likes and
// dislikes on comments and Markets.
export const commentsHandlers: Handlers = {
  comment: createComment,
  comments: getComments,
  'user-comments': getUserComments,
  'comment-threads': getContractCommentThreads,
  'comment-thread': getContractCommentThread,
  'edit-comment': editComment,
  'hide-comment': hideComment,
  'pin-comment': pinComment,
  'record-comment-view': recordCommentView,
  'leave-review': leaveReview,
  react: addOrRemoveReaction,
  'comment-reactions': getReactions,
  'get-comment': getCommentById,
  'pinned-comments': getPinnedComments,
  'comment-count': getCommentCount,
  'comment-edits': getCommentEdits,
  'get-user-rating': getUserRating,
  'get-user-reviews': getUserReviews,
  'get-my-review': getMyReview,
}
