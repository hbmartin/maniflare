export const safeJsonParse = (json: string | undefined | null) => {
  // Nothing stored is the common case. Answer it without the throw and catch
  // JSON.parse('') would cost: hooks call this while rendering.
  if (json == null || json === '') return null
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}
