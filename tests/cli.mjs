// Command line and npm package checks: catalog search, GLB export, and the viewer server.
//   node tests/cli.mjs            reads models from this clone
//   node tests/cli.mjs --remote   also downloads one model from the package's GitHub tag
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as library from '../src/node/library.js'
import { serve } from '../src/node/server.js'
import { pack } from '../src/pack.js'

const bin = new URL('../bin/polyinterior.js', import.meta.url).pathname
const run = (...args) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 })
const dir = mkdtempSync(join(tmpdir(), 'polyinterior-cli-'))
const local = file => readFile(join(library.ROOT, 'models', file))
let failed = 0
async function check(name, fn) {
  try {
    await fn()
    console.log('ok  ', name)
  } catch (error) {
    failed++
    console.log('FAIL', name + ':', error.message.split('\n')[0])
  }
}

await check('catalog search', () => {
  assert.equal(library.list().length, 1001)
  assert.equal(library.categories().reduce((n, c) => n + c.count, 0), 1001)
  assert.equal(library.list({ animated: true }).length, library.MODELS.filter(m => m.animated).length)
  assert.equal(library.find('#0453').id, 'chesterfield')
  assert.equal(library.find(1).id, 'bow-back')
  assert.equal(library.query('bow')[0].id, 'bow-back')
  assert.deepEqual(library.suggest('gramofone'), ['gramophone'])
  assert.deepEqual(library.info('bow-back').finishes.map(f => f.id), ['ink', 'birch', 'walnut'])
  assert.deepEqual(library.info('opal').light, { kelvin: 2700, mount: 'table', sources: 1 })
  assert.equal(library.info('bow-back').light, undefined)
})

await check('list, query and info commands', () => {
  let r = run('list', '--ids')
  assert.equal(r.status, 0)
  assert.equal(r.stdout.trim().split('\n').length, 1001)
  r = run('query', 'gramophone', '--json')
  assert.equal(JSON.parse(r.stdout)[0].id, 'gramophone')
  r = run('info', 'chesterfield', '--json')
  assert.equal(JSON.parse(r.stdout).number, '#0453')
  r = run('list', '-c', 'chairs', '--ids')
  assert.equal(r.stdout.trim().split('\n').length, library.list({ category: 'Chairs' }).length)
})

await check('mistakes exit with code 2 and a hint', () => {
  let r = run('info', 'gramofone')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /Did you mean gramophone/)
  r = run('export', 'bow-back', '--finish', 'teak')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /ink, birch, walnut/)
  assert.equal(run('list', '--level', '1').status, 2)
})

await check('export writes standalone GLBs in the picked finish', async () => {
  const r = run('export', 'bow-back', 'gramophone', '-l', '1', '-f', '1', '-o', dir, '--assets', library.ROOT, '--json')
  assert.equal(r.status, 0, r.stderr)
  const written = JSON.parse(r.stdout).map(w => w.path).sort()
  assert.deepEqual(written, [join(dir, 'bow-back-birch.lod1.glb'), join(dir, 'gramophone-walnut.lod1.glb')])
  const m = library.find('gramophone')
  const expected = await pack('gramophone.lod1.glb', local, { material: m.finishes[0], name: 'walnut', ...library.FINISHES.walnut })
  assert.ok(Buffer.from(expected).equals(readFileSync(join(dir, 'gramophone-walnut.lod1.glb'))))
  const one = join(dir, 'chair.glb')
  assert.equal(run('export', 'bow-back', '-o', one, '--assets', library.ROOT, '-q').status, 0)
  assert.ok(Buffer.from(await pack('bow-back.lod0.glb', local)).equals(readFileSync(one)))
})

await check('viewer server', async () => {
  const remote = await serve({ port: 0, assets: 'https://example.com/assets' })
  try {
    const page = await (await fetch(remote.url)).text()
    assert.match(page, /<meta name="polyinterior-assets" content="https:\/\/example.com\/assets\/">/)
    assert.equal((await fetch(remote.url + 'catalog.json')).status, 200)
    assert.equal((await fetch(remote.url + 'lighting.json')).status, 200)
    assert.equal((await fetch(remote.url + 'viewer.min.js')).headers.get('content-type'), 'text/javascript; charset=utf-8')
    assert.equal((await fetch(remote.url + 'models/bow-back.lod0.glb')).status, 404)
    assert.equal((await fetch(remote.url + 'package.json')).status, 404)
    assert.equal((await fetch(remote.url + 'src/node/cli.js')).status, 404)
  } finally {
    await remote.close()
  }
  const clone = await serve({ port: 0, assets: library.ROOT })
  try {
    assert.match(await (await fetch(clone.url)).text(), /content="">/)
    const glb = await fetch(clone.url + 'models/bow-back.lod0.glb')
    assert.equal(glb.status, 200)
    assert.equal(glb.headers.get('content-type'), 'model/gltf-binary')
    assert.equal((await fetch(clone.url + 'previews/bow-back.webp')).status, 200)
    for (const escape of ['models/..%2fpackage.json', 'models%2f..%2f..%2fetc/hosts', 'previews/..%2f..%2fpackage.json']) {
      assert.equal((await fetch(clone.url + escape)).status, 404, escape)
    }
  } finally {
    await clone.close()
  }
})

if (process.argv.includes('--remote')) {
  await check('export downloads from ' + library.ASSETS, async () => {
    const r = run('export', 'bow-back', '-l', '2', '-f', 'walnut', '-o', dir, '--assets', library.ASSETS, '-q')
    assert.equal(r.status, 0, r.stderr)
    const m = library.find('bow-back')
    const expected = await pack('bow-back.lod2.glb', local, { material: m.finishes[0], name: 'walnut', ...library.FINISHES.walnut })
    assert.ok(Buffer.from(expected).equals(readFileSync(join(dir, 'bow-back-walnut.lod2.glb'))))
  })
}

rmSync(dir, { recursive: true, force: true })
if (failed) process.exit(1)
console.log('Command line checks passed')
