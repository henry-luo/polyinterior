// Build the README gallery: animated previews and one overview sheet per 100 objects.
// Run from the repository root after `npm ci`. Requires Chrome and img2webp/cwebp (libwebp).
//   node tools/gallery.mjs                  all motion clips and sheets
//   node tools/gallery.mjs motion newton    selected motion clips
//   node tools/gallery.mjs sheets           overview sheets only
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'

const OUT = 'docs/images'
const MOTION = ['newton', 'metronome', 'fan', 'book-chest', 'barber-pole', 'tam-tam', 'guillotine', 'pendulum']
const FPS = 20, SIZE = 400, MAX_FRAMES = 90
const catalog = JSON.parse(await readFile('catalog.json'))
const [mode = 'all', ...picked] = process.argv.slice(2)
await mkdir(OUT, { recursive: true })

const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json',
  '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml' }
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '')
  if (path === '') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><body style="margin:0">')
  const body = await readFile(path).catch(() => null)
  if (!body) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(body)
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = 'http://127.0.0.1:' + server.address().port + '/'

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
const page = await browser.newPage({ viewport: { width: 800, height: 800 }, deviceScaleFactor: 2 })
page.on('pageerror', error => console.error(error))
// Step the viewer's frame loop by hand so every clip samples exact, evenly spaced times.
await page.addInitScript(() => {
  const queue = []
  window.requestAnimationFrame = callback => queue.push(callback)
  window.stepFrame = time => queue.splice(0).forEach(callback => callback(time))
})
await page.goto(origin)

async function motion(id) {
  const model = catalog.find(m => m.id === id)
  if (!model?.animated) throw new Error(id + ' is not an animated model')
  const glb = await readFile('models/' + id + '.lod0.glb')
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)))
  const clip = Math.max(...json.animations[0].samplers.map(s => json.accessors[s.input].max[0]))
  const count = Math.min(MAX_FRAMES, Math.round(clip * FPS))
  const step = clip / count
  await page.evaluate(async ({ model, size }) => {
    document.body.innerHTML = `<canvas style="width:${size}px;height:${size}px;display:block"></canvas>`
    const [{ createViewer }, { pack }] = await Promise.all([import('/viewer.min.js'), import('/src/pack.js')])
    const read = async name => new Uint8Array(await (await fetch('models/' + name)).arrayBuffer())
    const bytes = await pack(model.id + '.lod0.glb', read)
    window.viewer = createViewer(document.querySelector('canvas'))
    await new Promise(done => setTimeout(done, 50))
    await window.viewer.show(model, bytes, () => true)
    await new Promise(done => setTimeout(done, 400))
    window.viewer.play(true)
    window.stepFrame(0)
  }, { model, size: SIZE })
  const work = await mkdtemp(join(tmpdir(), 'polyinterior-motion-'))
  const frames = []
  for (let i = 0; i < count; i++) {
    const data = await page.evaluate(({ time, size }) => {
      window.stepFrame(time)
      // Composite onto the studio backdrop of the still previews and downsample the 2x render.
      const out = Object.assign(document.createElement('canvas'), { width: size, height: size })
      const g = out.getContext('2d')
      g.fillStyle = '#dfdbd8'
      g.fillRect(0, 0, size, size)
      g.imageSmoothingQuality = 'high'
      g.drawImage(document.querySelector('canvas'), 0, 0, size, size)
      return out.toDataURL('image/png').split(',')[1]
    }, { time: (i + 1) * step * 1000, size: SIZE })
    const file = join(work, String(i).padStart(3, '0') + '.png')
    await writeFile(file, Buffer.from(data, 'base64'))
    frames.push(file)
  }
  const target = join(OUT, id + '.webp')
  execFileSync('img2webp', ['-loop', '0', '-kmin', '3', '-kmax', '5', '-lossy', '-q', '72', '-m', '6', '-d', String(Math.round(step * 1000)),
    ...frames, '-o', target])
  await rm(work, { recursive: true })
  console.log(target, count, 'frames,', (await readFile(target)).length, 'bytes')
}

async function sheet(number) {
  const batch = catalog.slice((number - 1) * 100, number * 100)
  const data = await page.evaluate(async ids => {
    const out = Object.assign(document.createElement('canvas'), { width: 1560, height: 1560 })
    const g = out.getContext('2d')
    g.fillStyle = '#f7f5ef'
    g.fillRect(0, 0, out.width, out.height)
    g.imageSmoothingQuality = 'high'
    await Promise.all(ids.map(async (id, i) => {
      const image = new Image()
      image.src = 'previews/' + id + '.webp'
      await image.decode()
      g.drawImage(image, (i % 10) * 156 + 2, Math.floor(i / 10) * 156 + 2, 152, 152)
    }))
    return out.toDataURL('image/png').split(',')[1]
  }, batch.map(m => m.id))
  const work = await mkdtemp(join(tmpdir(), 'polyinterior-sheet-'))
  const png = join(work, 'sheet.png'), target = join(OUT, `collection-${number}.webp`)
  await writeFile(png, Buffer.from(data, 'base64'))
  execFileSync('cwebp', ['-quiet', '-q', '86', '-m', '6', png, '-o', target])
  await rm(work, { recursive: true })
  console.log(target, (await readFile(target)).length, 'bytes')
}

try {
  if (mode === 'all' || mode === 'motion') for (const id of picked.length ? picked : MOTION) await motion(id)
  if (mode === 'all' || mode === 'sheets') for (let n = 1; n <= Math.floor(catalog.length / 100); n++) await sheet(n)
} finally {
  await browser.close()
  server.close()
}
