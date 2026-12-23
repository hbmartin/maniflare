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

  // The hover fill behind white text keeps its light-mode shade in dark mode,
  // so it is declared once, outside the reversed ramp.
  const solidHover = `--color-primary-solid-hover: ${ramp[shades.indexOf(600)]};`
  return `
    html:root { ${declarations(ramp)} ${solidHover} }
    html:root.dark { ${declarations([...ramp].reverse())} }
  `
}
