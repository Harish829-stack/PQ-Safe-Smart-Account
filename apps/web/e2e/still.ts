import type { Page } from '@playwright/test'

interface Watch {
  stop(): string[]
}

/** What a visitor looks at or is about to click. */
const WATCHED = ':is(h1, h2, h3, button, .button, input, select, canvas, tr, dt, summary, .notice, .seal)'

/**
 * Follows the place and size of everything on the page through every frame, while `action` runs. Returns what moved, also if
 * it came back: a button that is wider for half a second makes the page shake.
 */
export async function whatMoves(page: Page, action: () => Promise<void>, within = 'main'): Promise<string[]> {
  await page.evaluate(
    ([selector]) => {
      const box = (element: Element) => {
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x: x + window.scrollX, y: y + window.scrollY, width, height }
      }
      const watched = [...document.querySelectorAll(selector as string)]
        .filter((element) => element.checkVisibility())
        .map((element) => ({
          element,
          name: `${element.tagName.toLowerCase()} "${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 40)}"`,
          before: box(element),
          moved: new Map<string, number>(),
        }))
      let isWatching = true
      const look = () => {
        for (const { element, before, moved } of watched) {
          if (!element.isConnected) moved.set('gone', 1)
          else
            for (const [side, now] of Object.entries(box(element))) {
              const by = Math.round(now - before[side as keyof typeof before])
              if (Math.abs(by) > Math.abs(moved.get(side) ?? 0)) moved.set(side, by)
            }
        }
        if (isWatching) requestAnimationFrame(look)
      }
      look()
      ;(window as unknown as { watch: Watch }).watch = {
        stop() {
          isWatching = false
          look()
          return watched.flatMap(({ name, moved }) =>
            moved.size ? [`${name}: ${[...moved].map(([side, by]) => `${side} ${by}`).join(', ')}`] : [],
          )
        },
      }
    },
    [`${within} ${WATCHED}`],
  )
  await action()
  return page.evaluate(() => (window as unknown as { watch: Watch }).watch.stop())
}
