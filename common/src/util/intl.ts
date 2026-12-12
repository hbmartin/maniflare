// Building an Intl formatter is far slower than formatting with one, and
// `n.toLocaleString(locale, options)` builds a new one on every call. Formatting
// helpers run in render and on animation frames, so they take a cached
// formatter from here instead. `numberFormat(l, o).format(n)` returns exactly
// what `n.toLocaleString(l, o)` does.

// Each cache holds one formatter per distinct locale and options. Callers pass
// a handful of fixed shapes, so the bound only matters if one ever passes
// something unbounded, like a computed timezone.
const MAX_CACHED_FORMATTERS = 200

const numberFormats = new Map<string, Intl.NumberFormat>()
const dateTimeFormats = new Map<string, Intl.DateTimeFormat>()

function cached<F>(
  cache: Map<string, F>,
  locale: string | undefined,
  options: object | undefined,
  create: () => F
): F {
  const key = `${locale ?? ''}|${JSON.stringify(options ?? {})}`
  let formatter = cache.get(key)
  if (!formatter) {
    if (cache.size >= MAX_CACHED_FORMATTERS) cache.clear()
    formatter = create()
    cache.set(key, formatter)
  }
  return formatter
}

// `locale` undefined means the runtime's default locale, as in toLocaleString.
export function numberFormat(
  locale: string | undefined,
  options?: Intl.NumberFormatOptions
) {
  return cached(
    numberFormats,
    locale,
    options,
    () => new Intl.NumberFormat(locale, options)
  )
}

export function dateTimeFormat(
  locale: string | undefined,
  options?: Intl.DateTimeFormatOptions
) {
  // The runtime timezone can change while a browser tab stays open.
  if (options?.timeZone === undefined)
    return new Intl.DateTimeFormat(locale, options)
  return cached(
    dateTimeFormats,
    locale,
    options,
    () => new Intl.DateTimeFormat(locale, options)
  )
}

export function getLocalTimezone() {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone
}
