import { dateTimeFormat } from 'common/util/intl'

// Dates are written by common/util/dates (the style guide's rule), in the
// Member's timezone: web/components/widgets/date-time.tsx.

/** The browser's timezone abbreviation, for a form that takes a local time. */
// Formatting today each call keeps the name right across a DST change.
export function getLocalTimezoneShort() {
  return dateTimeFormat('default', { timeZoneName: 'short' })
    .formatToParts(new Date())
    .find((part) => part.type === 'timeZoneName')?.value
}
