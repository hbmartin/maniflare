// Bodies are kept as JSON text, each serialized on arrival, so a body JSON
// can't hold doesn't break the response for the others.
const entries = []

function toJson(body) {
  // Expose named array properties separately in the JSON test response.
  const value = Array.isArray(body)
    ? { items: Array.from(body), diagnostic: body.diagnostic }
    : body
  try {
    return (
      JSON.stringify(value, (_key, item) =>
        typeof item === 'bigint' ? `${item}n` : item
      ) ?? 'null'
    )
  } catch {
    return JSON.stringify({ unserializable: typeof body })
  }
}

export default {
  async queue(batch) {
    for (const { body } of batch.messages) {
      // The local broker delivers the bytes encoding as an ArrayBuffer.
      if (body instanceof ArrayBuffer) {
        const digest = await crypto.subtle.digest('SHA-256', body)
        entries.push(
          toJson({
            byteLength: body.byteLength,
            sha256: Array.from(new Uint8Array(digest)),
          })
        )
      } else {
        entries.push(toJson(body))
      }
    }
  },
  fetch() {
    return new Response(`[${entries.join(',')}]`, {
      headers: { 'content-type': 'application/json' },
    })
  },
}
