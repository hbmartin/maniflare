import { APIHandler } from 'api/helpers/endpoint'

// Comment views were logged for analysis nothing in the app reads, so this
// instance keeps no log. The endpoint stays until the web stops calling it.
export const recordCommentView: APIHandler<
  'record-comment-view'
> = async () => ({
  status: 'success',
})
