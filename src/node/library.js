// Search the PolyInterior catalog and build standalone GLBs from model files that
// are downloaded on demand from the GitHub repository, or read from a local clone.
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pack } from '../pack.js'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const json = name => JSON.parse(readFileSync(join(ROOT, name), 'utf8'))
export const VERSION = json('package.json').version
export const SITE = 'https://henry-luo.github.io/polyinterior/'
// Each package release reads the models tagged with its own version.
export const ASSETS = `https://raw.githubusercontent.com/henry-luo/polyinterior/v${VERSION}/`
export const FINISHES = json('finishes.json')
export const LAMPS = json('lighting.json')
export const MODELS = json('catalog.json').map((m, i) => ({ ...m, number: i + 1 }))

export const number = m => '#' + String(m.number).padStart(4, '0')
const words = m => [m.id, m.title, m.category, ...(m.names ?? []), number(m)].join(' ').toLowerCase()

/** Models in catalog order. Filters: category (exact name, any case) and animated. */
export function list({ category, animated } = {}) {
  const wanted = category?.toLowerCase()
  return MODELS.filter(m => (!wanted || m.category.toLowerCase() === wanted) && (!animated || m.animated))
}

/**
 * Models whose ID, name, category or catalog number contains every word, as in
 * the viewer's search. An exact ID comes first, then models where every word
 * starts a word, such as "bow" in bow-back before rainbow.
 */
export function query(text, filters) {
  const terms = String(text).toLowerCase().trim().split(/\s+/).filter(Boolean)
  const rank = m => {
    if (terms.length === 1 && m.id === terms[0]) return 0
    const parts = words(m).split(/[^\p{L}\p{N}#]+/u)
    return terms.every(t => parts.some(w => w.startsWith(t))) ? 1 : 2
  }
  return list(filters).filter(m => terms.every(t => words(m).includes(t)))
    .map(m => [rank(m), m]).sort((a, b) => a[0] - b[0]).map(([, m]) => m)
}

/** A model by ID or catalog number (453 or #0453), or null. */
export function find(key) {
  const n = String(key).match(/^#?0*(\d+)$/)
  return n ? MODELS[Number(n[1]) - 1] ?? null : MODELS.find(m => m.id === key) ?? null
}

/** Up to three IDs close to a misspelt one. */
export function suggest(key) {
  const distance = (a, b) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
      const next = [i]
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]))
      row = next
    }
    return row[b.length]
  }
  return MODELS.map(m => [distance(String(key), m.id), m.id]).filter(([d]) => d <= 3)
    .sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, id]) => id)
}

/** Category names in catalog order with their model counts. */
export function categories() {
  const counts = new Map()
  for (const m of MODELS) counts.set(m.category, (counts.get(m.category) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count }))
}

/** The position (0 to 2) of a finish given as a position or a finish ID. */
export function finishIndex(model, choice = 0) {
  const i = /^[0-2]$/.test(String(choice)) ? Number(choice) : model.finishes.indexOf(choice)
  if (i < 0) throw new Error(`${model.id} has no finish "${choice}". Choose ${model.finishes.join(', ')} or 0 to 2.`)
  return i
}

/** The file name of a standalone GLB, such as bow-back-walnut.lod1.glb. */
export function fileName(model, level = 0, finish = 0) {
  return (finish ? model.id + '-' + model.finishes[finish] : model.id) + '.lod' + level + '.glb'
}

/** Everything the catalog records about a model, with sizes, finish names and links. */
export function info(key) {
  const m = find(key)
  if (!m) return null
  return {
    id: m.id, number: number(m), title: m.title, category: m.category, names: m.names ?? [],
    animated: m.animated,
    size_cm: m.hi.map((h, i) => Math.round((h - m.lo[i]) * 1000) / 10),
    finishes: m.finishes.map(id => ({ id, title: FINISHES[id].title })),
    ...(LAMPS[m.id] ? { light: { kelvin: LAMPS[m.id].kelvin, mount: LAMPS[m.id].mount, sources: LAMPS[m.id].ports.length } } : {}),
    levels: m.levels.map((l, i) => ({ level: i, triangles: l.triangles, source_bytes: l.bytes })),
    viewer: SITE + '#' + m.id,
  }
}

/**
 * Where model files come from: a URL or folder given here or in
 * POLYINTERIOR_ASSETS, the models of a repository clone, or GitHub.
 */
export function assetsBase(assets = process.env.POLYINTERIOR_ASSETS) {
  if (assets) return /^https?:\/\//.test(assets) ? assets.replace(/\/?$/, '/') : resolve(assets)
  return existsSync(join(ROOT, 'models', 'bow-back.lod0.glb')) ? ROOT : ASSETS
}

/**
 * A reader for model files from assetsBase(assets). Downloads go straight to
 * GitHub; each shared texture map is fetched once per reader.
 */
export function source(assets) {
  const base = assetsBase(assets)
  const remote = /^https?:\/\//.test(base)
  const maps = new Map()
  const load = async name => {
    if (!remote) return new Uint8Array(await readFile(join(base, 'models', name)))
    const url = base + 'models/' + name
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not download ${url} (HTTP ${response.status})`)
    return new Uint8Array(await response.arrayBuffer())
  }
  return name => {
    if (!name.endsWith('.png')) return load(name)
    if (!maps.has(name)) maps.set(name, load(name).catch(error => { maps.delete(name); throw error }))
    return maps.get(name)
  }
}

/**
 * Build a standalone GLB with embedded textures. Options: level (0 to 2), finish
 * (a position or finish ID), and assets (a URL or folder) or read (from source()).
 * Resolves to {name, bytes}.
 */
export async function exportGLB(key, { level = 0, finish = 0, assets, read } = {}) {
  const model = find(key)
  if (!model) throw new Error(`No model "${key}"`)
  if (![0, 1, 2].includes(Number(level))) throw new Error('Choose a level from 0 to 2')
  const i = finishIndex(model, finish)
  const look = i ? { material: model.finishes[0], name: model.finishes[i], ...FINISHES[model.finishes[i]] } : undefined
  const bytes = await pack(model.id + '.lod' + level + '.glb', read ?? source(assets), look)
  return { name: fileName(model, Number(level), i), bytes }
}
