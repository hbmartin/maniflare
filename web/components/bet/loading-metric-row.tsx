import { Row } from 'web/components/layout/row'

export function LoadingMetricRow() {
  return (
    <div className="motion-shimmer py-4">
      <Row className="mb-2 items-center gap-2">
        <div className="h-6 w-6 rounded-full bg-gray-200" />
        <div className="h-4 w-48 rounded-sm bg-gray-200 sm:w-96" />
      </Row>

      <Row className="mt-2 justify-between gap-4">
        <div className="h-4 w-16 rounded-sm bg-gray-200" />
        <div className="h-4 w-20 rounded-sm bg-gray-200" />
        <div className="h-4 w-20 rounded-sm bg-gray-200" />
        <div className="h-4 w-16 rounded-sm bg-gray-200" />
        <div className="h-4 w-16 rounded-sm bg-gray-200" />
        <div className="h-4 w-16 rounded-sm bg-gray-200" />
      </Row>
    </div>
  )
}
