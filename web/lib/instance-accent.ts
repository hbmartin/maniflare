// Relative luminance of the stock primary ramp in globals.css. The middle
// shade is slightly darker so white labels reach 4.5:1 on customized buttons.
const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
const luminances = [
  0.889, 0.8022, 0.6539, 0.4767, 0.302, 0.18, 0.117, 0.0829, 0.0557, 0.0419,
  0.0157,
]

export function instanceAccentStyles(hex: string) {
  const seed = [1, 3, 5].map((offset) =>
    parseInt(hex.slice(offset, offset + 2), 16)
  )
  const ramp = luminances.map((target) => shadeAtLuminance(seed, target))
  const declarations = (colors: string[]) =>
    shades
      .map((shade, index) => `--color-primary-${shade}: ${colors[index]};`)
      .join('')

  const hover = ramp[shades.indexOf(600)]
  return `
    html:root { ${declarations(ramp)} --color-primary-solid-hover: ${hover}; }
    html:root.dark { ${declarations([...ramp].reverse())} }
  `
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
    .map((channel) => channel.toFixed(2))
    .join(' ')
}

function relativeLuminance(rgb: number[]) {
  const [red, green, blue] = rgb.map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}
