// The polyinterior command: search the catalog, export standalone GLBs and run the
// viewer. Models download on demand from the GitHub repository.
import { spawn } from 'node:child_process'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as library from './library.js'
import { serve } from './server.js'

class UsageError extends Error {}

const FLAGS = {
  help: ['bool', 'h'], version: ['bool', 'v'], json: ['bool'], ids: ['bool'], limit: ['int'],
  category: ['text', 'c'], animated: ['bool', 'a'], level: ['int', 'l'], finish: ['text', 'f'], out: ['text', 'o'],
  assets: ['text'], quiet: ['bool', 'q'], port: ['int', 'p'], host: ['text'], open: ['bool'],
}
const SHORT = Object.fromEntries(Object.entries(FLAGS).filter(([, f]) => f[1]).map(([k, f]) => [f[1], k]))
const FILTERS = ['category', 'animated', 'limit', 'json', 'ids']
const COMMANDS = {
  list: { aliases: ['ls'], flags: FILTERS },
  query: { aliases: ['search', 'find'], flags: FILTERS },
  info: { aliases: ['show'], flags: ['json'] },
  categories: { flags: ['json'] },
  export: { flags: ['level', 'finish', 'out', 'assets', 'quiet', 'json'] },
  ui: { aliases: ['serve', 'open'], flags: ['port', 'host', 'open', 'level', 'finish', 'assets'] },
  help: { flags: [] },
}
const COMMAND = Object.fromEntries(Object.entries(COMMANDS).flatMap(([k, c]) => [[k, k], ...(c.aliases ?? []).map(a => [a, k])]))

export function parse(argv) {
  const opts = {}, args = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') { args.push(...argv.slice(i + 1)); break }
    if (!a.startsWith('-') || a === '-' || /^#\d+$/.test(a)) { args.push(a); continue }
    let [key, value] = a.startsWith('--') ? [a.slice(2), undefined] : [SHORT[a.slice(1)] ?? a.slice(1), undefined]
    if (key.includes('=')) [key, value] = [key.slice(0, key.indexOf('=')), key.slice(key.indexOf('=') + 1)]
    let negated = false
    if (!FLAGS[key] && key.startsWith('no-') && FLAGS[key.slice(3)]?.[0] === 'bool') { key = key.slice(3); negated = true }
    const flag = FLAGS[key]
    if (!flag) throw new UsageError(`Unknown option ${a}`)
    if (flag[0] === 'bool') {
      if (value != null) throw new UsageError(`--${key} takes no value`)
      opts[key] = !negated
      continue
    }
    if (value == null) {
      if (i + 1 >= argv.length) throw new UsageError(`--${key} needs a value`)
      value = argv[++i]
    }
    if (flag[0] === 'int' && !/^-?\d+$/.test(value)) throw new UsageError(`--${key} needs a whole number, not "${value}"`)
    opts[key] = flag[0] === 'int' ? +value : value
  }
  return { opts, args }
}

const err = (...s) => console.error(...s)
const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`
const mb = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`

function table(rows, columns) {
  const width = process.stdout.isTTY ? process.stdout.columns || 120 : Infinity
  const widths = columns.map(([title, key, max]) => Math.min(max, Math.max(title.length, ...rows.map(r => String(r[key] ?? '').length))))
  const cut = (s, w) => s.length > w ? s.slice(0, w - 1) + '…' : s.padEnd(w)
  const line = cells => cells.map((c, i) => cut(String(c ?? ''), widths[i])).join('  ').trimEnd().slice(0, width)
  console.log(line(columns.map(([title]) => title)))
  for (const r of rows) console.log(line(columns.map(([, key]) => r[key])))
}

function model(key) {
  const m = library.find(key)
  if (m) return m
  const close = library.suggest(key)
  throw new UsageError(`No model "${key}".${close.length ? ` Did you mean ${close.join(', ')}?` : ' Run "polyinterior query <words>".'}`)
}

function filters(opts) {
  if (opts.category && !library.categories().some(c => c.name.toLowerCase() === opts.category.toLowerCase())) {
    throw new UsageError(`No category "${opts.category}". Run "polyinterior categories".`)
  }
  return { category: opts.category, animated: opts.animated }
}

function show(models, opts) {
  const rows = opts.limit != null ? models.slice(0, Math.max(0, opts.limit)) : models
  if (opts.ids) return rows.forEach(m => console.log(m.id))
  if (opts.json) return console.log(JSON.stringify(rows.map(m => library.info(m.id)), null, 2))
  if (!rows.length) return err('No models match.')
  table(rows.map(m => ({ ...m, no: library.number(m), motion: m.animated ? 'yes' : '', finish: m.finishes.join(', ') })),
    [['NO', 'no', 5], ['ID', 'id', 24], ['TITLE', 'title', 40], ['CATEGORY', 'category', 22], ['ANIMATED', 'motion', 8], ['FINISHES', 'finish', 34]])
  if (rows.length < models.length) err(`Showing ${rows.length} of ${plural(models.length, 'model')}.`)
}

function info(args, opts) {
  if (args.length !== 1) throw new UsageError('Usage: polyinterior info <id|#number>')
  const r = library.info(model(args[0]).id)
  if (opts.json) return console.log(JSON.stringify(r, null, 2))
  const levels = r.levels.map(l => `L${l.level} ${l.triangles.toLocaleString('en')} triangles`).join(' · ')
  console.log([
    `${r.title} (${r.id}, ${r.number})`,
    `Category   ${r.category}${r.names.length ? `\nAlso       ${r.names.join(', ')}` : ''}`,
    `Size       ${r.size_cm.join(' × ')} cm (width × height × depth)`,
    `Levels     ${levels}`,
    `Finishes   ${r.finishes.map((f, i) => `${i} ${f.id} (${f.title})`).join(' · ')}`,
    `Animated   ${r.animated ? 'yes' : 'no'}`,
    ...(r.light ? [`Light      ${r.light.kelvin} K, ${r.light.sources} source${r.light.sources > 1 ? 's' : ''}, ${r.light.mount} mount`] : []),
    `Viewer     ${r.viewer}`,
  ].join('\n'))
}

function categories(opts) {
  const rows = library.categories()
  if (opts.json) return console.log(JSON.stringify(rows, null, 2))
  table(rows, [['CATEGORY', 'name', 40], ['MODELS', 'count', 6]])
}

async function exportModels(args, opts) {
  if (!args.length) throw new UsageError('Usage: polyinterior export <id|#number|all>... [options]')
  const models = args.includes('all') ? library.MODELS : args.map(model)
  const level = opts.level ?? 0
  if (![0, 1, 2].includes(level)) throw new UsageError('--level must be 0, 1 or 2')
  for (const m of models) {
    try { library.finishIndex(m, opts.finish ?? 0) } catch (error) { throw new UsageError(error.message) }
  }
  const single = models.length === 1 && opts.out?.toLowerCase().endsWith('.glb')
  const folder = single ? null : opts.out ?? '.'
  if (folder) {
    if (statSync(folder, { throwIfNoEntry: false })?.isFile()) throw new UsageError(`${folder} is a file. Name a folder with -o.`)
    mkdirSync(folder, { recursive: true })
  }
  const read = library.source(opts.assets)
  const written = []
  let next = 0
  // Four downloads at a time keep a large export moving without flooding the host.
  await Promise.all(Array.from({ length: Math.min(4, models.length) }, async () => {
    while (next < models.length) {
      const m = models[next++]
      const { name, bytes } = await library.exportGLB(m.id, { level, finish: opts.finish ?? 0, read })
      const path = single ? opts.out : join(folder, name)
      writeFileSync(path, bytes)
      written.push({ id: m.id, path, bytes: bytes.length })
      if (!opts.quiet && !opts.json) console.log(`${path}  ${mb(bytes.length)}`)
    }
  }))
  if (opts.json) console.log(JSON.stringify(written, null, 2))
  else if (!opts.quiet && models.length > 1) console.log(`Exported ${plural(written.length, 'GLB')}.`)
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]]
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
  child.on('error', () => err(`Open ${url} in a browser.`))
  child.unref()
}

async function ui(args, opts) {
  if (args.length > 1) throw new UsageError('Usage: polyinterior ui [id|#number] [options]')
  if ((opts.level != null || opts.finish != null) && !args.length) throw new UsageError('Name a model to open, such as: polyinterior ui gramophone --finish walnut')
  let hash = ''
  if (args.length) {
    const m = model(args[0]), level = opts.level ?? 0
    if (![0, 1, 2].includes(level)) throw new UsageError('--level must be 0, 1 or 2')
    let finish
    try { finish = library.finishIndex(m, opts.finish ?? 0) } catch (error) { throw new UsageError(error.message) }
    hash = '#' + m.id + (level ? '/' + level : '') + (finish ? '/' + m.finishes[finish] : '')
  }
  const host = opts.host ?? '127.0.0.1'
  const { url, assets, close } = await serve({ port: opts.port ?? 8080, host, fallback: opts.port == null ? 20 : 0, assets: opts.assets })
  console.log(`PolyInterior ${library.VERSION} viewer at ${url}${hash}`)
  console.log(`Models from ${assets}`)
  console.log('Press Ctrl+C to stop.')
  if (opts.open !== false) openBrowser(url + hash)
  await new Promise(resolve => {
    const stop = () => { close().then(resolve) }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  })
}

const HELP = {
  main: `PolyInterior ${library.VERSION}: 1,001 furniture and household models with three levels of detail and three finishes

Usage: polyinterior <command> [options]

Commands:
  list                      List every model in catalog order
  query <words>             Find models by ID, name, category or catalog number
  info <id>                 Show a model's size, levels, finishes and link
  categories                List categories with their model counts
  export <id>...            Write standalone GLBs with embedded textures
  ui [id]                   Open the viewer in a browser
  help [command]            Show help for a command

Models, textures and previews download on demand from the GitHub repository.

Examples:
  polyinterior query chair
  polyinterior export gramophone --level 1 --finish walnut
  polyinterior ui chesterfield`,
  list: `Usage: polyinterior list [options]

  -c, --category <name>     Only this category, such as Chairs
  -a, --animated            Only models with an animation
      --limit <n>           Show at most n models
      --json                Print each model's details as JSON
      --ids                 Print one ID per line`,
  query: `Usage: polyinterior query <words> [options]

Matches models whose ID, title, other names, category or catalog number
(such as #0453) contains every word. Case doesn't matter.

  -c, --category <name>     Only this category
  -a, --animated            Only models with an animation
      --limit <n>           Show at most n models
      --json                Print each model's details as JSON
      --ids                 Print one ID per line`,
  info: `Usage: polyinterior info <id|#number> [--json]

Shows the size in centimetres, triangles per level, the three finishes and a
link to the model in the online viewer.`,
  categories: `Usage: polyinterior categories [--json]`,
  export: `Usage: polyinterior export <id|#number|all>... [options]

Downloads a model and its texture maps, applies the finish and writes one GLB
with everything embedded, such as gramophone-walnut.lod1.glb.

  -l, --level <0-2>         0 full detail (default), 1 game, 2 mobile
  -f, --finish <id|0-2>     A finish ID from "info", or its position (default 0)
  -o, --out <path>          Output folder (default: current folder), or a .glb
                            file name when exporting one model
      --assets <url|dir>    Read models from another URL or a local clone
  -q, --quiet               Print nothing on success
      --json                Print the written files as JSON`,
  ui: `Usage: polyinterior ui [id|#number] [options]

Serves the viewer on this computer and opens it in your browser.

  -l, --level <0-2>         Open the model at this level
  -f, --finish <id|0-2>     Open the model in this finish
  -p, --port <n>            Port (default 8080, or the next free one)
      --host <name>         Interface to listen on (default 127.0.0.1)
      --no-open             Don't open a browser
      --assets <url|dir>    Read models from another URL or a local clone`,
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const { opts, args } = parse(argv)
    if (opts.version && !args.length) return console.log(library.VERSION)
    if (!args.length) return console.log(HELP.main)
    const word = args.shift()
    const command = COMMAND[word]
    if (!command) throw new UsageError(`Unknown command "${word}". Run "polyinterior help".`)
    if (command === 'help') return console.log(HELP[COMMAND[args[0]] ?? 'main'])
    if (opts.help) return console.log(HELP[command])
    const allowed = new Set(['help', 'version', ...COMMANDS[command].flags])
    const wrong = Object.keys(opts).filter(k => !allowed.has(k))
    if (wrong.length) throw new UsageError(`${command} does not take ${wrong.map(k => '--' + k).join(', ')}`)
    if (opts.json && opts.ids) throw new UsageError('Choose --json or --ids')
    switch (command) {
      case 'list': return show(library.list(filters(opts)), opts)
      case 'query':
        if (!args.length) throw new UsageError('Usage: polyinterior query <words> [options]')
        return show(library.query(args.join(' '), filters(opts)), opts)
      case 'info': return info(args, opts)
      case 'categories': return categories(opts)
      case 'export': return await exportModels(args, opts)
      case 'ui': return await ui(args, opts)
    }
  } catch (error) {
    err(`polyinterior: ${error.message}`)
    process.exitCode = error instanceof UsageError ? 2 : 1
  }
}
