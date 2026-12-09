const bodies = []

export default {
  queue(batch) {
    for (const { body } of batch.messages) {
      // Expose named array properties separately in the JSON test response.
      bodies.push(
        Array.isArray(body)
          ? { items: Array.from(body), diagnostic: body.diagnostic }
          : body
      )
    }
  },
  fetch() {
    return Response.json(bodies)
  },
}
