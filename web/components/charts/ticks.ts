// Round values for a chart's value axis, from `min` to `max`. The drawn
// charts and the server-rendered one share them, so the axis stays put when
// the one takes over from the other.
export const getOptimalTickValues = (min: number, max: number, maxTicks: number = 6) => {
  const range = max - min

  if (range === 0) {
    return [min, min, min]
  }

  // Determine the magnitude of the range
  const magnitude = Math.floor(Math.log10(range))
  const normalizedRange = range / Math.pow(10, magnitude)

  // Define nice step sizes based on the normalized range
  const niceSteps = [1, 2, 2.5, 5, 10]
  let step =
    niceSteps.find((s) => normalizedRange / s >= 2 && normalizedRange / s <= maxTicks - 1) ??
    normalizedRange / 2
  step *= Math.pow(10, magnitude)

  // Adjust start and end to be multiples of the step
  let start = Math.floor(min / step) * step
  let end = Math.ceil(max / step) * step

  // Ensure start and end include min and max
  if (start > min) start -= step
  if (end < max) end += step

  const ticks = []
  const epsilon = step / 1e6 // To handle floating point precision issues
  for (let i = start; i <= end + epsilon; i += step) {
    const tick = Number((Math.round(i / step) * step).toFixed(10))
    ticks.push(tick)
  }

  // Always include min and max if they're not already in the ticks
  if (ticks[0] > min) ticks.unshift(min)
  if (ticks[ticks.length - 1] < max) ticks.push(max)

  // Remove any ticks outside the range
  const finalTicks = ticks.filter((tick) => tick >= min && tick <= max)

  return finalTicks
}
