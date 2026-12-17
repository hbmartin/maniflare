import { type RefObject, useEffect } from 'react'

import { useSafeLayoutEffect } from 'client-common/hooks/use-safe-layout-effect'

/**
 * Slides one indicator, the tab underline or the segmented control's pill,
 * to the chosen item (decision Q34). The indicator is a `.motion-indicator`
 * inside the list, which is positioned; `selector` finds the chosen item
 * among its siblings. Until it's placed the items show their own static
 * selection, as the server rendered it. Placing it marks the list
 * `data-indicator`, and from then on motion.css hides the items' own.
 *
 * An underline keeps to the list's foot; a pill (`cover`) covers the item,
 * on whichever row it wraps to.
 */
export function useSlidingIndicator(
  indicator: RefObject<HTMLElement | null>,
  selector: string,
  chosen: string | number | undefined,
  cover = false
) {
  // A change of choice slides it, once it has been placed. The first
  // placement waits for the observer below: placing it here would force a
  // layout of the page for each indicator while the page hydrates.
  useSafeLayoutEffect(() => {
    const element = indicator.current
    if (element?.parentElement?.hasAttribute('data-indicator'))
      placeIndicator(element, selector, { slide: true, cover })
  }, [indicator, selector, chosen, cover])

  // The observer reports each item's size once the browser has laid the
  // list out, which places it, and again when a size changes (fonts
  // loading, a narrower window), which puts it back in place. Items added
  // later (a tab that appears once its data loads) are observed as they
  // come, and a change to the list puts the indicator back in place.
  useEffect(() => {
    const element = indicator.current
    const list = element?.parentElement
    if (!element || !list) return
    const place = () => placeIndicator(element, selector, { slide: false, cover })
    if (typeof ResizeObserver === 'undefined') return place()
    const observer = new ResizeObserver(place)
    const observed = new Set<Element>()
    const observeItems = () => {
      for (const item of list.children) {
        if (item === element || observed.has(item)) continue
        observed.add(item)
        observer.observe(item)
      }
    }
    observeItems()
    const watcher =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver((records) => {
            for (const record of records)
              for (const node of record.removedNodes)
                if (node instanceof Element && observed.delete(node)) observer.unobserve(node)
            observeItems()
            place()
          })
    watcher?.observe(list, { childList: true })
    return () => {
      watcher?.disconnect()
      observer.disconnect()
    }
  }, [indicator, selector, cover])
}

type Box = { x: number; y: number; width: number; height: number }

/**
 * Puts the indicator on the list's chosen item. It moves by transform
 * alone: sliding to an item of another size, it starts scaled to the old
 * size and settles at the new, so the CSS transition carries both.
 */
export function placeIndicator(
  indicator: HTMLElement,
  selector: string,
  options: { slide: boolean; cover: boolean }
) {
  const list = indicator.parentElement
  const target = list?.querySelector<HTMLElement>(`:scope > ${selector}`)
  if (!list || !target) {
    list?.removeAttribute('data-indicator')
    delete indicator.dataset.box
    return
  }
  const to: Box = {
    x: target.offsetLeft,
    y: options.cover ? target.offsetTop : 0,
    width: target.offsetWidth,
    height: options.cover ? target.offsetHeight : 0,
  }
  const box = JSON.stringify(to)
  if (indicator.dataset.box === box && list.hasAttribute('data-indicator')) return
  const from: Box | undefined = indicator.dataset.box
    ? JSON.parse(indicator.dataset.box)
    : undefined
  indicator.dataset.box = box
  indicator.style.width = `${to.width}px`
  if (options.cover) indicator.style.height = `${to.height}px`

  const at = (b: Box, scale = '') => `translate(${b.x}px, ${b.y}px)${scale}`
  const moving = options.slide && !!from && to.width > 0 && (!options.cover || to.height > 0)
  // Jump to the start without a transition, then let it run to the end.
  indicator.style.transition = 'none'
  indicator.style.transform = moving
    ? at(from, ` scale(${from.width / to.width}, ${options.cover ? from.height / to.height : 1})`)
    : at(to)
  void indicator.offsetWidth
  indicator.style.transition = ''
  if (moving) indicator.style.transform = at(to)
  list.setAttribute('data-indicator', '')
}
