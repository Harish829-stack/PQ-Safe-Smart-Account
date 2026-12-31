'use client'
import { useEffect, useRef } from 'react'

const LIGHT = [228, 224, 252]
const DARK = [44, 28, 128]
const HEIGHT = 384
const EMPTY = 16 * 40

const shade = (byte: number) =>
  `rgb(${LIGHT.map((from, i) => Math.round(from + (((DARK[i] as number) - from) * byte) / 255)).join(' ')})`

/** The squares fill the width and about the given height, so a short signature gets larger ones. */
function layout(width: number, count: number, height: number) {
  const size = Math.min(28, Math.max(4, Math.sqrt((width * height) / count)))
  const columns = Math.max(1, Math.floor(width / size))
  return { columns, cell: width / columns, rows: Math.ceil(count / columns) }
}

function draw(canvas: HTMLCanvasElement, bytes: Uint8Array | undefined, changed: number | undefined, wanted: number) {
  const width = canvas.clientWidth
  const context = canvas.getContext('2d')
  if (!width || !context) return
  const { columns, cell, rows } = layout(width, bytes?.length ?? EMPTY, wanted)
  const height = Math.ceil(rows * cell)
  const scale = window.devicePixelRatio || 1
  canvas.style.height = `${height}px`
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  context.scale(scale, scale)
  const square = (index: number, color: string, grow = 0) => {
    context.fillStyle = color
    context.fillRect(
      (index % columns) * cell - grow,
      Math.floor(index / columns) * cell - grow,
      cell - 1 + 2 * grow,
      cell - 1 + 2 * grow,
    )
  }
  for (let i = 0; i < (bytes?.length ?? columns * rows); i++) square(i, bytes ? shade(bytes[i] as number) : '#e8e6f3')
  if (changed !== undefined) square(changed, '#e5393f', Math.max(1, 6 - cell / 2))
}

/**
 * A signature as squares, one for each byte. The darker the square, the higher the byte. A click picks one. Next to
 * it, a button or a field does the same for the keyboard.
 */
export function SignatureBytes({
  bytes,
  changed,
  onPick,
  height = HEIGHT,
}: {
  bytes: Uint8Array | undefined
  changed: number | undefined
  onPick: (index: number) => void
  height?: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let width = 0
    const observer = new ResizeObserver(() => {
      // Drawing sets the height, so only a new width needs a new drawing.
      if (canvas.clientWidth === width) return
      width = canvas.clientWidth
      draw(canvas, bytes, changed, height)
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [bytes, changed, height])
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !bytes) return
    const pick = (event: MouseEvent) => {
      const box = canvas.getBoundingClientRect()
      const { columns, cell } = layout(canvas.clientWidth, bytes.length, height)
      const index =
        Math.floor((event.clientY - box.top) / cell) * columns + Math.floor((event.clientX - box.left) / cell)
      if (index < bytes.length) onPick(index)
    }
    canvas.addEventListener('click', pick)
    return () => canvas.removeEventListener('click', pick)
  })
  // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas without a tabindex takes no focus
  return <canvas ref={ref} className="bytes" aria-hidden="true" data-signed={bytes ? true : undefined} />
}
