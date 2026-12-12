import {
  getInstanceAccentShades,
  INSTANCE_ACCENT_SHADES,
} from 'common/instance-accent'

export function instanceAccentStyles(hex: string) {
  const shades = INSTANCE_ACCENT_SHADES
  const ramp = getInstanceAccentShades(hex, shades).map((rgb) =>
    rgb.map((channel) => channel.toFixed(2)).join(' ')
  )
  const declarations = (colors: string[]) =>
    shades
      .map((shade, index) => `--color-primary-${shade}: ${colors[index]};`)
      .join('')

  const rampShade = (shade: (typeof shades)[number]) =>
    ramp[shades.indexOf(shade)]
  // Solid fills behind white text keep their light-mode shades in dark mode,
  // so they are declared once, outside the reversed ramp.
  const solid = [
    `--color-primary-solid-hover: ${rampShade(600)};`,
    `--color-primary-solid-from: ${rampShade(800)};`,
    `--color-primary-solid-via: ${rampShade(700)};`,
    `--color-primary-solid-to: ${rampShade(600)};`,
  ].join(' ')
  return `
    html:root { ${declarations(ramp)} ${solid} }
    html:root.dark { ${declarations([...ramp].reverse())} }
  `
}
