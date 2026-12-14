type Action = 'bet' | 'order' | 'follow' | 'create' | 'comment' | 'resolution' | 'vote' | 'sell'

const colors = ['#3662ff', '#ffb802', '#f76074', '#19bc9a', '#60c5ff']

/** A short, decorative flourish alongside the action's own accessible receipt. */
export function celebrate(action: Action) {
  if (
    typeof document === 'undefined' ||
    document.hidden ||
    !Element.prototype.animate ||
    !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
  )
    return

  const burst = document.createElement('div')
  burst.dataset.celebration = action
  burst.setAttribute('aria-hidden', 'true')
  burst.style.cssText =
    'position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:2147483647'
  document.body.append(burst)
  const small = action === 'follow' || action === 'comment' || action === 'vote'
  const count = small ? 12 : 26
  const radius = Math.min(window.innerWidth * 0.44, small ? 125 : 250)

  // Two fans leave the center of the confirmation clear, even on a phone.
  const animations = Array.from({ length: count }, (_, i) => {
    const piece = document.createElement('span')
    const side = i % 2 ? 1 : -1
    const x = side * radius * (0.38 + Math.random() * 0.62)
    const y = -(25 + Math.random() * radius * 0.65)
    const spin = side * (90 + Math.random() * 240)
    piece.style.cssText = `position:absolute;top:48%;left:50%;width:7px;height:${i % 3 ? 12 : 7}px;background:${colors[i % colors.length]};border-radius:${i % 3 ? 2 : 9}px`
    burst.append(piece)
    return piece.animate(
      [
        { transform: `translate(${side * 24}px,0) scale(.3)`, opacity: 0 },
        { opacity: 1, offset: 0.12 },
        {
          transform: `translate(${x * 0.78}px,${y}px) rotate(${spin}deg)`,
          opacity: 1,
          offset: 0.45,
        },
        { transform: `translate(${x}px,${y + 110}px) rotate(${spin * 2}deg)`, opacity: 0 },
      ],
      { duration: (small ? 480 : 680) + Math.random() * 180, easing: 'ease-out', fill: 'both' }
    ).finished
  })
  void Promise.allSettled(animations).then(() => burst.remove())
}
