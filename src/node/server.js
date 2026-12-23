// Serve the PolyInterior viewer from this package. The package holds the page,
// scripts and catalog; models, previews and shadows come from the assets base,
// which is the GitHub repository unless a local folder or another URL is given.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, posix } from 'node:path'
import { ROOT, assetsBase } from './library.js'

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary',
}
// Only these package files are served; asset folders are served from a local assets folder.
const PAGE = ['index.html', 'style.css', 'mark.svg', 'viewer.min.js', 'src/app.js', 'src/pack.js', 'catalog.json', 'finishes.json', 'lighting.json']
const FOLDERS = ['models/', 'previews/', 'shadows/']

/**
 * Start the viewer server. Options: port (0 picks a free one), host, fallback
 * (how many later ports to try when one is busy) and assets (a URL or folder).
 * Resolves to {server, url, port, assets, close}.
 */
export function serve({ port = 8080, host = '127.0.0.1', fallback = 0, assets } = {}) {
  const base = assetsBase(assets)
  const remote = /^https?:\/\//.test(base)
  let page = null
  const html = async () => page ??= (await readFile(join(ROOT, 'index.html'), 'utf8'))
    .replace('<head>', `<head>\n<meta name="polyinterior-assets" content="${remote ? base : ''}">`)
  const server = createServer(async (req, res) => {
    const headers = { 'Cache-Control': 'no-cache' }
    try {
      // Resolve dot segments before matching, so models/../ can't reach other files.
      const url = posix.normalize('/' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname)).slice(1) || 'index.html'
      if (url === 'index.html') return res.writeHead(200, { ...headers, 'Content-Type': TYPES['.html'] }).end(await html())
      const folder = !remote && FOLDERS.find(f => url.startsWith(f))
      if (!PAGE.includes(url) && !folder) return res.writeHead(404, headers).end('Not found')
      const path = join(folder ? base : ROOT, url)
      if (folder && !path.startsWith(join(base, folder))) return res.writeHead(403, headers).end()
      const body = await readFile(path)
      res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body)
    } catch {
      res.writeHead(404, headers).end('Not found')
    }
  })
  return new Promise((done, fail) => {
    let tries = 0
    server.on('error', error => {
      if (error.code === 'EADDRINUSE' && tries++ < fallback) server.listen(++port, host)
      else fail(error)
    })
    server.on('listening', () => {
      const { port: actual } = server.address()
      const shown = ['0.0.0.0', '::', '127.0.0.1'].includes(host) ? 'localhost' : host
      const url = `http://${shown.includes(':') ? `[${shown}]` : shown}:${actual}/`
      const close = () => new Promise(r => { server.close(r); server.closeAllConnections() })
      done({ server, url, port: actual, assets: base, close })
    })
    server.listen(port, host)
  })
}
