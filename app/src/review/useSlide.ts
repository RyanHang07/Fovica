import { useCallback, useLayoutEffect, useRef } from 'react'

type Direction = -1 | 1

const ENTER_MS = 300
const LEAVE_MS = 200
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'

/**
 * Slides from one reference to the next: the old picture leaves one way while
 * the new one follows it in. The new reference is live from the first frame,
 * so Enter and the arrow keys never wait, and a quick second step replaces the
 * animation. A view transition would cover the page and take its clicks.
 */
export function useSlide(id: string | undefined, index: number, reducedMotion: boolean) {
  const picture = useRef<HTMLElement>(null)
  const side = useRef<HTMLDivElement>(null)
  const asked = useRef<Direction | null>(null)
  const last = useRef<{ id: string; index: number; image: HTMLImageElement } | null>(null)

  useLayoutEffect(() => {
    const figure = picture.current
    const image = figure?.querySelector('img')
    const before = last.current
    last.current = id && image ? { id, index, image } : null
    if (!id || !figure || !image || !before || before.id === id) return

    // Undo and the filter jump without a direction; their place in the library tells.
    const direction = asked.current ?? (index < before.index ? -1 : 1)
    asked.current = null
    const from = (px: number) => (reducedMotion ? 'none' : `translateX(${direction * px}px)`)

    const leaving = before.image.cloneNode() as HTMLImageElement
    leaving.className = 'review-leaving'
    leaving.alt = ''
    leaving.setAttribute('aria-hidden', 'true')
    figure.append(leaving)

    const enter = { duration: reducedMotion ? LEAVE_MS : ENTER_MS, easing: EASE }
    const running = [
      image.animate([{ opacity: 0, transform: from(40) }, { opacity: 1, transform: 'none' }], enter),
      leaving.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: from(-40) }], {
        duration: LEAVE_MS,
        easing: EASE,
        fill: 'forwards',
      }),
    ]
    if (side.current) {
      running.push(
        side.current.animate([{ opacity: 0, transform: from(12) }, { opacity: 1, transform: 'none' }], enter),
      )
    }
    running[1].onfinish = () => leaving.remove()
    return () => {
      leaving.remove()
      for (const animation of running) animation.cancel()
    }
  }, [id, index, reducedMotion])

  /** Say which way the next change goes. */
  const heading = useCallback((direction: Direction) => {
    asked.current = direction
  }, [])

  return { picture, side, heading }
}
