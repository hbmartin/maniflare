import { useRef, useState } from 'react'
import { ScaleTime, scaleTime } from 'd3-scale'

import { useEvent } from 'client-common/hooks/use-event'
import { Contract } from 'common/contract'

// What a chart needs to know of its time range and zoom, without the code that
// draws it. A page can hold these from its first paint and load the chart
// later (see generic-charts.tsx).

// Where a market's chart ends: when it resolved, or closed if it has closed.
// Null while it is open: the chart runs to now.
export const getEndDate = (contract: Contract, now = Date.now()) => {
  const { closeTime, resolutionTime } = contract
  const isClosed = !!closeTime && now > closeTime
  const endDate = resolutionTime ?? (isClosed ? closeTime : null)
  return endDate ?? null
}

export const getRightmostVisibleDate = (
  contractEnd: number | null | undefined,
  lastActivity: number | null | undefined,
  now: number
) => {
  if (contractEnd != null) {
    return contractEnd
  } else if (lastActivity != null) {
    // client-DB clock divergence may cause last activity to be later than now
    return Math.max(lastActivity, now)
  } else {
    return now
  }
}

export type ZoomParams = {
  svgRef: React.MutableRefObject<SVGSVGElement | null>
  rescale: (scale: ScaleTime<number, number> | null, syncZoomer?: boolean) => void
  rescaleBetween: (start: number | Date, end: number | Date) => void
  // full region
  xScale: ScaleTime<number, number>
  // visible region
  viewXScale: ScaleTime<number, number>
  // initializers
  setXScale: (xScale: ScaleTime<number, number>) => void
  // The chart's zoom gesture, told of a zoom made some other way: moved
  // across by `translateX` pixels and scaled by `k`.
  setZoomSync: (sync: (translateX: number, k: number) => void) => void
}

export const useZoom = (
  onRescale?: (xScale: ScaleTime<number, number> | null) => void
): ZoomParams => {
  const svgRef = useRef<SVGSVGElement>(null)
  const syncRef = useRef<((translateX: number, k: number) => void) | undefined>(undefined)
  const xScaleRef = useRef<ScaleTime<number, number>>(scaleTime())

  const [viewXScale, setViewXScale] = useState<ScaleTime<number, number>>(scaleTime())

  const rescale = useEvent((scale: ScaleTime<number, number> | null, syncZoomer = true) => {
    onRescale?.(scale)
    const xScale = xScaleRef.current
    const newXScale = scale ?? xScale
    setViewXScale(() => newXScale)

    // keep zoomer in sync
    if (!xScale || !newXScale || !svgRef.current || !syncZoomer) return

    const [min, max] = xScale.domain()
    const [low, high] = newXScale.domain()

    const scaleFactor = (max.valueOf() - min.valueOf()) / (high.valueOf() - low.valueOf())

    const translation = newXScale(min) - newXScale(low)

    syncRef.current?.(translation, scaleFactor)
  })

  const rescaleBetween = useEvent((start: number | Date, end: number | Date) => {
    const xScale = xScaleRef.current
    if (xScale) rescale(xScale.copy().domain([start, end]))
  })

  const xScale = xScaleRef.current

  return {
    svgRef,
    rescale,
    rescaleBetween,
    setZoomSync: (sync) => {
      syncRef.current = sync
    },
    setXScale: (scale) => {
      xScaleRef.current = scale
      setViewXScale(() => scale)
    },
    xScale: xScale ?? scaleTime(),
    viewXScale: viewXScale ?? xScale ?? scaleTime(),
  }
}
