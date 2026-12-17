const waitForImagesAbove = (element: HTMLElement, timeoutMs: number) => {
  const elementTop = element.getBoundingClientRect().top + window.scrollY
  const pending = Array.from(document.images).filter((img) => {
    const imgTop = img.getBoundingClientRect().top + window.scrollY
    return imgTop < elementTop && !img.complete
  })
  if (pending.length === 0) return Promise.resolve()

  return Promise.race([
    Promise.all(
      pending.map(
        (img) =>
          new Promise<void>((resolve) => {
            img.addEventListener('load', () => resolve(), { once: true })
            img.addEventListener('error', () => resolve(), { once: true })
          })
      )
    ),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ])
}

export const scrollIntoViewCentered = (element: HTMLElement) => {
  // Wait a moment for the layout to settle.
  setTimeout(async () => {
    // Wait for images above the target to load so the layout settles before we scroll;
    // otherwise late-loading images push the target below the centered position.
    await waitForImagesAbove(element, 1500)

    // The document scrolls on every page. Safari ignores
    // scrollIntoView({ block: 'center' }) for it, so work out the middle.
    const elementRect = element.getBoundingClientRect()
    const absoluteElementTop = elementRect.top + window.scrollY
    const halfWindowHeight = window.innerHeight / 2
    const middle =
      absoluteElementTop -
      halfWindowHeight +
      Math.min(elementRect.height / 2, halfWindowHeight - 58)
    window.scrollTo(0, middle)
  }, 100)
}
