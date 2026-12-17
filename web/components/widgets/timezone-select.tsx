import { useContext, useEffect, useId, useState } from 'react'

import { Select } from 'web/components/widgets/select'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { browserTimezone, DateContext } from 'web/lib/member-timezone'

const AUTOMATIC = ''

/**
 * The timezone dates show in: the browser's own (automatic), or one the
 * Member picks, such as their home timezone while they travel.
 */
export function TimezoneSelect() {
  const id = useId()
  const { timeZone, chosen, chooseTimezone } = useContext(DateContext)
  // Read in the browser once the page has loaded, and again when it's shown:
  // the server's list of timezones can differ from the browser's, it has no
  // browser timezone, and the browser's can change while the page is open.
  const [browser, setBrowser] = useState<{ own: string; zones: string[] }>()
  const shown = usePageShownCount()
  useEffect(() => {
    setBrowser({ own: browserTimezone(), zones: listedTimezones() })
  }, [shown])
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

/**
 * The browser's timezones, with UTC: Intl lists only regions (Etc/UTC
 * aliases to UTC and isn't listed), but some Members want a fixed UTC.
 */
export function listedTimezones() {
  const zones =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  return zones.includes('UTC') ? zones : [...zones, 'UTC'].sort()
}
