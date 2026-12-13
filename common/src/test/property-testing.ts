/** Pass the seed and path from a failed fast-check assertion to replay it. */
export const propertyParameters = (numRuns: number) => ({
  seed: Number(process.env.FAST_CHECK_SEED ?? 0x5eed),
  path: process.env.FAST_CHECK_PATH,
  numRuns: Number(process.env.FAST_CHECK_NUM_RUNS ?? numRuns),
})
