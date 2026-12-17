// Diagonal stripes, for an SVG fill.
export const DiagonalPattern = (props: {
  id: string
  color: string
  strokeWidth?: number
  size?: number
}) => {
  const { id, color, strokeWidth = 3, size = 15 } = props
  return (
    <pattern
      id={id}
      patternUnits="userSpaceOnUse"
      width={size}
      height={size}
      patternTransform="rotate(-45)"
    >
      <rect width={strokeWidth} height={size} fill={color}></rect>
    </pattern>
  )
}
