import dynamic from 'next/dynamic'

import { LoadingContent } from '../widgets/loading-content'

// Only mount an editor after the member chooses to write.
export const DescriptionEditor = dynamic(
  () => import('./description-editor').then((m) => m.DescriptionEditor),
  { loading: LoadingContent }
)
export const ReviewPanel = dynamic(
  () => import('../reviews/review-panel').then((m) => m.ReviewPanel),
  {
    loading: LoadingContent,
  }
)
export const EditCommentModal = dynamic(
  () => import('../comments/edit-comment-modal').then((m) => m.EditCommentModal),
  { loading: LoadingContent }
)
export const ContractCommentInput = dynamic(
  () => import('../comments/comment-input').then((m) => m.ContractCommentInput),
  { loading: LoadingContent }
)
