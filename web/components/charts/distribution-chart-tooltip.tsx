import { Row } from 'web/components/layout/row'

export const DistributionChartTooltip = (props: {
  ttProps: { x: number; y: number }
  getX: (x: number) => string
  formatY: (y: number) => string
}) => {
  const { ttProps, formatY } = props
  const { y } = ttProps
  const x = props.getX(ttProps.x)

  return (
    <Row className="items-center gap-2">
      <span className="font-semibold">{x}</span>
      <span className="text-ink-600">{formatY(y)}</span>
    </Row>
  )
}
