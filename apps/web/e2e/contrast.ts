import type { Page } from '@playwright/test'

const CONTROLS = 'button, a, summary, .tile'

/**
 * Every control whose text is hard to read in any of its states. The automatic checks see each control only as it is, and
 * skip the ones that are disabled. This one also points at each control, and makes each button wait and be disabled.
 */
export async function unreadableControls(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: CONTROLS })
  const point = async (forcedPseudoClasses: string[]) => {
    // A page that has just redrawn itself may have dropped a control, which then has no state to check.
    for (const nodeId of nodeIds)
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses }).catch(() => undefined)
  }
  const atRest = await page.evaluate(measure, { selector: CONTROLS, pointer: '' })
  await point(['hover'])
  const pointedAt = await page.evaluate(measure, { selector: CONTROLS, pointer: ', pointed at' })
  await point([])
  await cdp.detach()
  return [...atRest, ...pointedAt]
}

/** Runs in the page, without a pause, so that the page can't change in between. */
function measure({ selector, pointer }: { selector: string; pointer: string }): string[] {
  type Color = [red: number, green: number, blue: number, alpha: number]
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('no canvas to read colors with')
  const parse = (color: string): Color => {
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
    const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data
    return [red, green, blue, alpha / 255]
  }
  const over = ([r, g, b, a]: Color, [r2, g2, b2]: Color): Color => {
    const mix = (top: number, bottom: number) => top * a + bottom * (1 - a)
    return [mix(r, r2), mix(g, g2), mix(b, b2), 1]
  }
  const background = (element: Element | null): Color => {
    if (!element) return [255, 255, 255, 1]
    const own = parse(getComputedStyle(element).backgroundColor)
    return own[3] === 1 ? own : over(own, background(element.parentElement))
  }
  const luminance = ([red, green, blue]: Color) => {
    const linear = (value: number) => {
      const share = value / 255
      return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
  }
  const contrast = (element: Element) => {
    const behind = background(element)
    const text = over(parse(getComputedStyle(element).color), behind)
    const [light = 0, dark = 0] = [luminance(text), luminance(behind)].sort((a, b) => b - a)
    return (light + 0.05) / (dark + 0.05)
  }

  const problems: string[] = []
  const check = (element: Element, state: string) => {
    const ratio = contrast(element)
    if (ratio < 4.5) problems.push(`${element.textContent?.trim()} (${state}${pointer}): ${ratio.toFixed(2)}`)
  }
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (!element.checkVisibility({ visibilityProperty: true })) continue
    const { transition } = element.style
    element.style.transition = 'none' // the final colors, not the ones on the way
    check(element, 'as it is')
    if (element instanceof HTMLButtonElement) {
      const isDisabled = element.disabled
      const pending = element.getAttribute('aria-disabled')
      element.disabled = false
      element.setAttribute('aria-disabled', 'true')
      if (element.matches('.button')) check(element, 'waiting')
      element.removeAttribute('aria-disabled')
      element.disabled = true
      check(element, 'disabled')
      element.disabled = isDisabled
      if (pending !== null) element.setAttribute('aria-disabled', pending)
    }
    element.style.transition = transition
  }
  return problems
}
