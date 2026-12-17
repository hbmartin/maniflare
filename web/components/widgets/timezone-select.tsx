import { useContext, useEffect, useId, useState } from 'react'

import { Select } from 'web/components/widgets/select'
import { browserTimezone, DateContext } from 'web/lib/member-timezone'

const AUTOMATIC = ''

/**
 * The timezone dates show in: the browser's own (automatic), or one the
 * Member picks, such as their home timezone while they travel.
 */
export function TimezoneSelect() {
  const id = useId()
  const { timeZone, chosen, chooseTimezone } = useContext(DateContext)
  // Read in the browser once the page has loaded: the server's list of
  // timezones can differ from the browser's, and it has no browser timezone.
  const [browser, setBrowser] = useState<{ own: string; zones: string[] }>()
  useEffect(() => {
    setBrowser({
      own: browserTimezone(),
      zones: typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [],
    })
  }, [])
  const zones = browser?.zones ?? []

  return (
    <div className="text-ink-700 flex items-center justify-between gap-3 text-sm">
      <label htmlFor={id}>Timezone</label>
      <Select
        id={id}
        className="h-9! max-w-56"
        value={chosen ? timeZone : AUTOMATIC}
        onChange={(event) => chooseTimezone(event.currentTarget.value || undefined)}
      >
        <option value={AUTOMATIC}>Automatic{browser ? ` (${label(browser.own)})` : ''}</option>
        {(chosen && !zones.includes(timeZone) ? [timeZone, ...zones] : zones).map((zone) => (
          <option key={zone} value={zone}>
            {label(zone)}
          </option>
        ))}
      </Select>
    </div>
  )
}

const label = (zone: string) => zone.replaceAll('_', ' ')
