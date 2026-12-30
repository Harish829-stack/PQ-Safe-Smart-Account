// Makes public/how-it-works.mp4 and its first picture from flow.html, one frame at a time. Needs ffmpeg with libx264.
// Usage: node media/render.mjs
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const FPS = 30
const PAGES = 4
const web = join(import.meta.dirname, '..')
const output = (name) => join(web, 'public', name)
const work = mkdtempSync(join(tmpdir(), 'pq-vault-video-'))
const fonts = pathToFileURL(join(web, 'node_modules/@fontsource-variable')).href
const page = join(work, 'flow.html')
writeFileSync(page, readFileSync(join(import.meta.dirname, 'flow.html'), 'utf8').replaceAll('FONTS', fonts))

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined,
)
const open = async () => {
  const tab = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  await tab.goto(pathToFileURL(page).href)
  await tab.evaluate(() => document.fonts.load('600 20px Rethink').then(() => document.fonts.ready))
  return tab
}
const tabs = await Promise.all(Array.from({ length: PAGES }, open))
const length = await tabs[0].evaluate('LENGTH')
const frames = Math.round(length * FPS)
const name = (frame) => join(work, `${String(frame).padStart(5, '0')}.png`)
await Promise.all(
  tabs.map(async (tab, first) => {
    for (let frame = first; frame < frames; frame += PAGES) {
      await tab.evaluate((time) => window.draw(time), frame / FPS)
      await tab.screenshot({ path: name(frame) })
    }
  }),
)
// The picture before it plays: the moment when the vault refuses.
await tabs[0].evaluate((time) => window.draw(time), length - 5)
await tabs[0].screenshot({ path: output('how-it-works.png') })
await browser.close()

const encoder = spawn(
  'ffmpeg',
  ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(work, '%05d.png'), '-c:v', 'libx264'].concat([
    '-preset',
    'slow',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    output('how-it-works.mp4'),
  ]),
  { stdio: 'inherit' },
)
const [code] = await once(encoder, 'exit')
rmSync(work, { recursive: true })
if (code !== 0) throw new Error(`ffmpeg ended with ${code}`)
console.log(`${frames} frames, ${length} seconds`)
