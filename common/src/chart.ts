import { mapValues } from 'lodash'

export type Point<X, Y, T = unknown> = { x: X; y: Y; obj?: T }
export type HistoryPoint<T = unknown> = Point<number, number, T>
export type DistributionPoint<T = unknown> = Point<number, number, T>
export type ValueKind = 'Ṁ' | 'percent' | 'amount' | 'date'

export type MultiPoints = { [answerId: string]: HistoryPoint<never>[] }

/** answer  -> base 64 encoded */
export type MultiBase64Points = { [answerId: string]: string }
/** [x, y] */
export type SerializedPoint = Readonly<[number, number]>

// Encodes chart points compactly for page props, as base64url. With btoa,
// not Node's Buffer: a browser bundle that names Buffer gets its polyfill.
export function pointsToBase64(points: SerializedPoint[]) {
  const bytes = new Uint8Array(new Float64Array(points.flatMap((p) => [p[0], p[1]])).buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function base64toPoints(base64urlString: string) {
  const b64 = base64urlString.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(b64)
  const u = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  const f = new Float64Array(u.buffer)

  const points = [] as { x: number; y: number }[]
  for (let i = 0; i < f.length; i += 2) {
    points.push({ x: f[i], y: f[i + 1] })
  }
  return points
}

export const unserializeBase64Multi = (data: MultiBase64Points) => {
  return mapValues(data, (text) => base64toPoints(text))
}

export const serializeMultiPoints = (data: { [answerId: string]: HistoryPoint[] }) => {
  return mapValues(data, (points) => points.map(({ x, y }) => [x, y] as [number, number]))
}

export const maxMinBin = <P extends HistoryPoint>(points: P[], bins: number) => {
  if (points.length < bins || bins <= 0) return points

  const min = points[0].x
  const max = points[points.length - 1].x
  const binWidth = Math.ceil((max - min) / bins)

  // for each bin, get the max, min, and median in that bin
  // TODO: time-weighted average instead of median?
  const result = []
  let lastInBin = points[0]
  for (let i = 0; i < bins; i++) {
    const binStart = min + i * binWidth
    const binEnd = binStart + binWidth
    const binPoints = points.filter((p) => p.x >= binStart && p.x < binEnd)
    if (binPoints.length === 0) {
      // insert a synthetic point at the start of the bin to prevent long diagonal lines
      result.push({ ...lastInBin, x: binEnd })
    } else if (binPoints.length <= 3) {
      lastInBin = binPoints[binPoints.length - 1]
      result.push(...binPoints)
    } else {
      lastInBin = binPoints[binPoints.length - 1]
      binPoints.sort((a, b) => a.y - b.y)
      const min = binPoints[0]
      const max = binPoints[binPoints.length - 1]
      const median = binPoints[Math.floor(binPoints.length / 2)]
      result.push(...[min, max, median].sort((a, b) => a.x - b.x))
    }
  }

  return result
}

// Thins points to a few from each of at most `stretches` runs of equal
// length: the first, the last, the lowest and the highest of the run. Only
// points that are there are kept, in the order they were in, so the last
// point of all is always one of them and nothing is placed at a time the
// line was not at.
export const thinPoints = <P extends { x: number; y: number }>(points: P[], stretches: number) => {
  const size = Math.max(1, Math.ceil(points.length / Math.max(1, stretches)))
  const kept: P[] = []
  for (let start = 0; start < points.length; start += size) {
    const end = Math.min(start + size, points.length)
    let lowest = start
    let highest = start
    for (let i = start; i < end; i++) {
      if (points[i].y < points[lowest].y) lowest = i
      if (points[i].y > points[highest].y) highest = i
    }
    const indexes = [start, lowest, highest, end - 1].sort((a, b) => a - b)
    indexes.forEach((index, i) => {
      if (i === 0 || index !== indexes[i - 1]) kept.push(points[index])
    })
  }
  return kept
}

// The most chart points a market page carries. A chart with more is thinned on
// the server, and the Member's range or zoom fetches the rest of a window.
export const MAX_PAGE_CHART_POINTS = 500

// A line cut down to at most `limit` points, keeping the highs and lows of
// every stretch, its first point and its last one exactly. A line that fits is
// returned as it is.
export const thinToLimit = <P extends { x: number; y: number }>(points: P[], limit: number) => {
  if (points.length <= limit) return points
  if (limit <= 0) return []
  const lastPoint = points[points.length - 1]
  if (limit === 1) return [lastPoint]
  // Each stretch keeps up to four points: its first, last, lowest and highest.
  if (limit < 4) return [points[0], lastPoint]
  return thinPoints(points, Math.floor(limit / 4))
}

// Several lines cut down to at most `limit` points in all. Each line gets an
// equal share, and a line that needs less than its share leaves the rest to
// the others.
export const thinLines = <P extends { x: number; y: number }>(
  lines: { [id: string]: P[] },
  limit: number
) => {
  const ids = Object.keys(lines).sort((a, b) => lines[a].length - lines[b].length)
  const thinned: { [id: string]: P[] } = {}
  let left = limit
  ids.forEach((id, i) => {
    const share = Math.floor(left / (ids.length - i))
    thinned[id] = thinToLimit(lines[id], share)
    left -= thinned[id].length
  })
  return thinned
}
