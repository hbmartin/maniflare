import { dateTimeFormat } from './util/intl'

// A note pinned to a point on a Market's chart, as its row is stored:
// written out here, since a domain type can't import the schema's Row (the
// schema types its JSON columns with domain types). common/db/types checks
// that it matches the row.
export type ChartAnnotation = {
  id: number
  contract_id: string
  answer_id: string | null
  comment_id: string | null
  event_time: number
  text: string | null
  external_url: string | null
  thumbnail_url: string | null
  prob_change: number | null
  creator_id: string
  creator_name: string
  creator_username: string
  creator_avatar_url: string
  user_id: string | null
  up_votes: number
  down_votes: number
  created_time: number
}

export function formatChartAnnotationDate(
  timestamp: number,
  options: Intl.DateTimeFormatOptions
) {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return 'Invalid Date'
  return dateTimeFormat('en-US', options).format(date)
}
