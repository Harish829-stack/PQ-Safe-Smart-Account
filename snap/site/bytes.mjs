// Draws a signature as squares, one for each byte. The darker the square, the higher the byte.

const LIGHT = [228, 224, 252]
const DARK = [44, 28, 128]
const ERROR = '#e5393f'
const HEIGHT = 384
const EMPTY = 16 * 40

const shade = (byte) => `rgb(${LIGHT.map((from, i) => Math.round(from + ((DARK[i] - from) * byte) / 255)).join(' ')})`

/** The squares fill the width and about HEIGHT, so a short signature gets larger ones. */
function layout(width, count) {
  const size = Math.min(24, Math.max(4, Math.sqrt((width * HEIGHT) / count)))
  const columns = Math.max(1, Math.floor(width / size))
  return { columns, cell: width / columns, rows: Math.ceil(count / columns) }
}

let drawing = 0

export function drawBytes(canvas, bytes, { changed, animate = false } = {}) {
  const width = canvas.clientWidth
  if (!width) return
  const count = bytes?.length ?? EMPTY
  const { columns, cell, rows } = layout(width, count)
  const height = Math.ceil(rows * cell)
  const scale = devicePixelRatio || 1
  canvas.style.height = `${height}px`
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')
  context.scale(scale, scale)

  const square = (index, color, grow = 0) => {
    context.fillStyle = color
    const [x, y] = [(index % columns) * cell, Math.floor(index / columns) * cell]
    context.fillRect(x - grow, y - grow, cell - 1 + 2 * grow, cell - 1 + 2 * grow)
  }
  const id = ++drawing
  const draw = (from, to) => {
    for (let index = from; index < to; index++) square(index, shade(bytes[index]))
  }
  if (!bytes) {
    for (let index = 0; index < columns * rows; index++) square(index, '#e8e6f3')
    return
  }
  if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    draw(0, count)
    if (changed !== undefined) square(changed, ERROR, Math.max(1, 6 - cell / 2))
    return
  }
  const start = performance.now()
  let done = 0
  const frame = (now) => {
    if (id !== drawing) return // something newer is being drawn
    const next = Math.min(count, Math.ceil((count * Math.max(0, now - start)) / 700))
    draw(done, next)
    done = next
    if (done < count) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

/** The byte under a click, if there is one. */
export function byteAt(canvas, event, count) {
  const box = canvas.getBoundingClientRect()
  const { columns, cell } = layout(canvas.clientWidth, count)
  const index = Math.floor((event.clientY - box.top) / cell) * columns + Math.floor((event.clientX - box.left) / cell)
  return index < count ? index : undefined
}
