export type Rgb = [number, number, number]

/**
 * A theme colour as its RGB channels, read from the CSS variable that
 * holds it ("37 92 221"), so an instance's accent and dark mode come with
 * it. The fallback if the variable isn't set.
 */
export function themeRgb(variable: string, fallback: Rgb): Rgb {
  const channels = getComputedStyle(document.documentElement)
    .getPropertyValue(variable)
    .trim()
    .split(/\s+/)
    .map(Number)
  return channels.length === 3 && channels.every(Number.isFinite) ? (channels as Rgb) : fallback
}
