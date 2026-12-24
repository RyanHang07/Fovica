/** What stays put while the window changes size: the same in every state. */
const STEADY = '.fld-wordmark, .fld-status-dot, .fld-status-name'
/** Always moves as one piece. */
const WHOLE = 'button, a, input, textarea, select, progress, svg, img, figure, li, dt, dd'

const RISE_MS = 340
/** The last piece starts at most this long after the first. */
const SPREAD_MS = 420
const STEP_MS = 24

export interface Entrance {
  /** Start the stagger, once the browser is ready to show it. */
  play: () => void
  /** Show everything now. */
  finish: () => void
}

interface Piece {
  el: HTMLElement
  order: number
  frames: PropertyIndexedKeyframes
}

/** The visible pieces of the window, down to single buttons, tiles and cards. */
function pieces(panel: HTMLElement): Piece[] {
  const frame = panel.getBoundingClientRect()
  const found: Piece[] = []
  const visit = (el: Element) => {
    if (!(el instanceof HTMLElement) || el.matches(STEADY)) return
    const box = el.getBoundingClientRect()
    if (box.width < 2 || box.height < 2) return
    if (box.bottom <= frame.top || box.top >= frame.bottom) return
    const style = getComputedStyle(el)
    // A box with its own fill or outline arrives with its contents.
    const drawn = style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.borderLeftWidth !== '0px'
    const hasText = [...el.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
    )
    const order = box.top + box.left * 0.15
    if (drawn || hasText || !el.childElementCount || el.matches(WHOLE)) {
      found.push({ el, order, frames: { opacity: ['0', style.opacity], translate: ['0 14px', '0 0'] } })
      return
    }
    // A plain container only brings its divider line.
    if (style.borderTopWidth !== '0px' || style.borderBottomWidth !== '0px') {
      const frames = {
        borderTopColor: ['transparent', style.borderTopColor],
        borderBottomColor: ['transparent', style.borderBottomColor],
      }
      found.push({ el, order, frames })
    }
    for (const child of el.children) visit(child)
  }
  for (const child of panel.children) visit(child)
  return found.sort((a, b) => a.order - b.order)
}

/** Hide the window's new contents, ready to rise in one after another, from
    the top left, `after` ms from `play`. */
export function stageEntrance(panel: HTMLElement, after: number): Entrance {
  const parts = pieces(panel)
  const step = Math.min(STEP_MS, SPREAD_MS / Math.max(1, parts.length))
  const animations = parts.map(({ el, frames }, index) => {
    const animation = el.animate(frames, {
      duration: RISE_MS,
      delay: after + index * step,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'backwards',
    })
    animation.pause()
    return animation
  })
  return {
    play: () => animations.forEach((animation) => animation.play()),
    finish: () => animations.forEach((animation) => animation.finish()),
  }
}
