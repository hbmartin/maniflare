// Relative luminance of the stock primary ramp in globals.css. The middle
// shade is slightly darker so white labels reach 4.5:1 on customized buttons.
const SHADE_LUMINANCE = {
  50: 0.889,
  100: 0.8022,
  200: 0.6539,
  300: 0.4767,
  400: 0.302,
  500: 0.18,
  600: 0.117,
  700: 0.0829,
  800: 0.0557,
  900: 0.0419,
  950: 0.0157,
}

type AccentShade = keyof typeof SHADE_LUMINANCE

export const INSTANCE_ACCENT_SHADES: readonly AccentShade[] = Object.keys(
  SHADE_LUMINANCE
).map((shade) => Number(shade) as AccentShade)

export function getInstanceAccentColor(value: unknown) {
  const color = typeof value === 'string' ? value.trim() : undefined
  return color && /^#[\da-f]{6}$/i.test(color) ? color : undefined
}

/** Returns RGB channels for each requested shade of a validated hex color. */
export function getInstanceAccentShades(
  hex: string,
  shades: readonly AccentShade[]
) {
  const seed = [1, 3, 5].map((offset) =>
    parseInt(hex.slice(offset, offset + 2), 16)
  )
  return shades.map((shade) => shadeAtLuminance(seed, SHADE_LUMINANCE[shade]))
}

function shadeAtLuminance(seed: number[], target: number) {
  const endpoint = relativeLuminance(seed) > target ? 0 : 255
  const decreasing = endpoint === 0
  const mix = (weight: number) =>
    seed.map((channel) => channel + (endpoint - channel) * weight)

  // Luminance moves monotonically as we mix toward black or white.
  let low = 0
  let high = 1
  for (let i = 0; i < 16; i++) {
    const middle = (low + high) / 2
    const darker = relativeLuminance(mix(middle)) < target
    if (darker === decreasing) high = middle
    else low = middle
  }
  return mix((low + high) / 2)
}

function relativeLuminance(rgb: number[]) {
  const [red, green, blue] = rgb.map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}
