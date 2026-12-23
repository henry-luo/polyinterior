import { pack } from './pack.js'

const $ = selector => document.querySelector(selector)
const mobile = matchMedia('(max-width:760px)')
// Models, previews and shadows load from this folder or URL. The npm package's
// server points it at the GitHub repository; the public site leaves it empty.
const assets = document.querySelector('meta[name="polyinterior-assets"]')?.content ?? ''
const saved = new Set()
try {
  for (const id of JSON.parse(localStorage.getItem('polyinterior.saved') || '[]')) saved.add(id)
} catch { /* Session-only bookmarks when storage is disabled. */ }

const featured = [
  'chesterfield', 'mushroom', 'gramophone', 'wing', 'alarm', 'ginger',
  'electric-guitar', 'bow-back', 'retro-tv', 'mirrorless', 'globe', 'architect',
  'tulip-table', 'krater', 'twin-reflex', 'fan', 'low-sofa', 'rotary',
  'four-poster', 'record-player', 'upright-piano', 'mosaic-lamp', 'sneakers', 'balance'
]
const cards = $('#cards'), stage = $('#stage'), link = $('#get')
const category = $('#category'), query = $('#query'), detail = $('#detail')
const canvas = $('canvas'), poster = $('#poster')
const controls = ['#play-motion', '#spin-model', '#wire', '#floor']
const enabled = id => $(id).getAttribute('aria-pressed') === 'true'
const toggle = (id, value = !enabled(id)) => $(id).setAttribute('aria-pressed', value)
const icon = (id, name) => $(id + ' use').setAttribute('href', '#' + name)
const label = (id, title) => $(id).setAttribute('aria-label', $(id).title = title)
const caption = select => select.parentNode.querySelector('span').textContent = select.selectedOptions[0].text
const format = n => n.toLocaleString('en-US')
let all = [], results = [], model, viewer, request, timeout
let menu = {}, finish = 0, lamps = {}
let limit = 0

function notice(message) {
  clearTimeout(timeout)
  $('#toast').textContent = message
  timeout = setTimeout(() => { $('#toast').textContent = '' }, 2200)
}

function addCards() {
  const batch = document.createDocumentFragment()
  for (const m of results.slice(limit, limit + 48)) {
    const card = document.createElement('button')
    card.className = 'card'
    card.dataset.id = m.id
    card.title = m.title
    card.innerHTML = '<span class="thumb"><img loading="lazy" alt=""><svg class="motion"><use href="#play"/></svg><svg class="kept"><use href="#save"/></svg></span><strong></strong><small></small>'
    card.querySelector('img').src = assets + 'previews/' + m.id + '.webp'
    card.querySelector('strong').textContent = m.title
    card.querySelector('small').textContent = m.category
    if (!m.animated) card.querySelector('.motion').remove()
    card.querySelector('.kept').toggleAttribute('hidden', !saved.has(m.id))
    if (m === model) card.setAttribute('aria-current', 'true')
    card.onclick = () => open(m)
    batch.append(card)
    limit++
  }
  cards.append(batch)
}

function filter() {
  const terms = query.value.toLowerCase().trim().split(/\s+/)
  results = all.filter(m =>
    (!category.value || category.value === m.category) &&
    (!enabled('#animated') || m.animated) &&
    (!enabled('#saved') || saved.has(m.id)) &&
    terms.every(word => m.search.includes(word)))
  const order = $('#order').value
  if (order === 'featured') results.sort((a,b) => a.rank - b.rank)
  if (order === 'alpha') results.sort((a,b) => a.title.localeCompare(b.title, 'en'))
  if (order === 'small') results.sort((a,b) => a.levels[0].triangles - b.levels[0].triangles)
  caption(category)
  $('#category-wrap').classList.toggle('filtered', !!category.value)
  $('#total').textContent = format(results.length)
  $('#empty').hidden = !!results.length
  $('#empty p').textContent = enabled('#saved') && !saved.size ? 'Save models with the bookmark button.' : 'No matching models'
  cards.replaceChildren()
  limit = 0
  addCards()
  $('.results').scrollTop = 0
  for (const button of document.querySelectorAll('.ident button')) button.disabled = results.length < 2
}

function updateBookmark() {
  toggle('#bookmark', saved.has(model.id))
  label('#bookmark', saved.has(model.id) ? 'Remove from saved' : 'Save model')
  $('#saved-count').textContent = saved.size || ''
  cards.querySelector('[aria-current] .kept')?.toggleAttribute('hidden', !saved.has(model.id))
}

// A lamp's light settings, with its first finish swapped for the one on show.
function lamp() {
  const light = lamps[model.id]
  if (!light) return null
  const shown = key => key === model.finishes[0] ? model.finishes[finish] : key
  return { ...light, emit: light.emit.map(shown), pass: (light.pass ?? []).map(shown) }
}

// The light switch stays where it was as you move between lamps.
function updateLight() {
  const on = enabled('#light')
  $('#light').hidden = !lamps[model.id]
  label('#light', on ? 'Turn light off' : 'Turn light on')
  stage.classList.toggle('lit', on && Boolean(lamps[model.id]))
  viewer?.light(on)
}

function cameraReset() {
  $('#camera').value = 'studio'
  caption($('#camera'))
  toggle('#spin-model', false)
  viewer?.spin(false)
  viewer?.fit()
}

function updateMotion() {
  const play = enabled('#play-motion')
  icon('#play-motion', play ? 'pause' : 'play')
  label('#play-motion', play ? 'Pause animation' : 'Play animation')
  viewer?.play(play)
}

// The first finish is baked into each GLB; the others are applied while packing.
function look() {
  if (!finish) return undefined
  return { material: model.finishes[0], name: model.finishes[finish], ...menu[model.finishes[finish]] }
}

function updateFinish() {
  $('#swatches').replaceChildren(...model.finishes.map((key, i) => {
    const button = document.createElement('button')
    const f = menu[key]
    button.title = f.title
    button.setAttribute('aria-label', f.title)
    button.setAttribute('aria-pressed', i === finish)
    button.style.setProperty('--swatch', f.swatch || f.color)
    button.classList.toggle('glass', f.transmission > 0)
    button.onclick = () => { if (finish !== i) { finish = i; open(model) } }
    return button
  }))
  $('#finish-name').textContent = menu[model.finishes[finish]].title
}

function updateTitle() {
  document.title = model.title + ' — PolyInterior'
  $('h2').textContent = model.title
  $('#group').textContent = model.category
  $('#number').textContent = '#' + String(model.number).padStart(4, '0')
  const cm = model.hi.map((x,i) => Math.round((x - model.lo[i]) * 1000) / 10)
  $('#size').textContent = cm.join(' × ') + ' cm'
  $('#triangles').textContent = format(model.levels[detail.value].triangles) + ' triangles'
  caption(detail)
  updateFinish()
  updateBookmark()
}

function path() {
  return '#' + model.id + (detail.value === '0' ? '' : '/' + detail.value) + (finish ? '/' + model.finishes[finish] : '')
}

async function load() {
  request?.abort()
  request = new AbortController()
  const { signal } = request
  const source = model.id + '.lod' + detail.value + '.glb'
  const file = (finish ? model.id + '-' + model.finishes[finish] : model.id) + '.lod' + detail.value + '.glb'
  if (link.href) URL.revokeObjectURL(link.href)
  link.removeAttribute('href')
  link.setAttribute('aria-disabled', 'true')
  link.querySelector('small').textContent = ''
  // Show a hint over the empty stage until the model is ready. The still preview
  // appears only if the 3D view fails.
  stage.classList.remove('failed')
  stage.classList.add('loading')
  poster.hidden = true
  $('#status').textContent = 'Loading 3D model…'
  updateTitle()
  const module = import('../viewer.min.js').catch(() => null)
  try {
    const bytes = await pack(source, async name => {
      const response = await fetch(assets + 'models/' + name, {signal})
      if (!response.ok) throw new Error(name + ' unavailable')
      return new Uint8Array(await response.arrayBuffer())
    }, look())
    if (signal.aborted) return
    link.href = URL.createObjectURL(new Blob([bytes], {type: 'model/gltf-binary'}))
    link.download = file
    link.setAttribute('aria-disabled', 'false')
    link.querySelector('small').textContent = (bytes.length / 1e6).toFixed(2) + ' MB'
    const engine = await module
    if (signal.aborted) return
    if (!engine) throw new Error('Viewer could not load')
    viewer ??= engine.createViewer(canvas, assets)
    updateMotion()
    viewer.light(enabled('#light'))
    await viewer.show(model, bytes, () => !signal.aborted, lamp())
    if (signal.aborted) return
    stage.classList.remove('loading')
    $('#status').textContent = ''
  } catch (error) {
    if (signal.aborted) return
    console.warn(error)
    stage.classList.replace('loading', 'failed')
    poster.src = assets + 'previews/' + model.id + '.webp'
    poster.hidden = false
    $('#status').textContent = link.href ? '3D unavailable. Check WebGL 2 or download the GLB.' : 'Model unavailable. Select again to retry.'
  }
}

function open(next, route = true, choice) {
  if (mobile.matches && !document.body.classList.contains('open')) {
    document.body.classList.add('open')
    $('.library').inert = true
    $('header').inert = true
    $('#back').focus()
  }
  const changed = model !== next
  model = next
  if (choice !== undefined) finish = choice
  else if (changed) finish = 0
  if (route && location.hash !== path()) {
    const push = mobile.matches && !location.hash
    history[push ? 'pushState' : 'replaceState']({overlay: push || history.state?.overlay}, '', path())
  }
  cards.querySelector('[aria-current]')?.removeAttribute('aria-current')
  cards.querySelector('[data-id="' + model.id + '"]')?.setAttribute('aria-current', 'true')
  if (changed) {
    $('#camera').value = 'studio'
    caption($('#camera'))
    $('#play-motion').hidden = !model.animated
    toggle('#play-motion', false)
    updateMotion()
  }
  updateLight()
  load()
}

// Wide screens keep Share and the download in the top bar. On phones the model view
// covers the top bar, so Share sits by the bookmark and the download under the model.
function placeDownload() {
  const share = $('#copy')
  share.classList.toggle('square', mobile.matches)
  if (mobile.matches) {
    $('#bookmark').before(share)
    $('article').append(link)
  } else $('nav').append(share, link)
}

function step(delta) {
  if (results.length < 2) return
  let i = results.indexOf(model)
  if (i < 0) i = delta > 0 ? -1 : 0
  const index = (i + delta + results.length) % results.length
  while (limit <= index) addCards()
  open(results[index])
  cards.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
}

function expand(value) {
  document.body.classList.toggle('expanded', value)
  label('#expand-view', value ? 'Exit expanded view' : 'Expand viewer')
  icon('#expand-view', value ? 'close' : 'expand')
  if (!mobile.matches) {
    $('.library').inert = value
    $('header').inert = value
  }
}

function closeOverlay() {
  document.body.classList.remove('open')
  $('.library').inert = false
  $('header').inert = false
  cards.querySelector('[aria-current]')?.focus({preventScroll:true})
  if (mobile.matches) document.title = 'PolyInterior — 3D model library'
}

function route() {
  const [id, ...rest] = location.hash.slice(1).split('/')
  const target = all.find(m => m.id === id)
  // A link names an optional level (0 to 2) and finish in either order, such as #opal/1/peach.
  const level = rest.find(part => /^[0-2]$/.test(part))
  detail.value = level ?? '0'
  if (target) open(target, false, Math.max(0, target.finishes.indexOf(rest.find(part => !/^[0-2]$/.test(part)))))
  else if (mobile.matches) closeOverlay()
  else open(results[0] || all[0], false)
}

function back() {
  if (history.state?.overlay) history.back()
  else {
    history.replaceState(null, '', location.pathname + location.search)
    closeOverlay()
  }
}

async function init() {
  const files = await Promise.all(['catalog.json', 'finishes.json', 'lighting.json'].map(name => fetch(name)))
  if (files.some(file => !file.ok)) throw new Error('Catalog unavailable')
  ;[all, menu, lamps] = await Promise.all(files.map(file => file.json()))
  all.forEach((m,i) => {
    m.number = i + 1
    m.search = [m.id, m.title, m.category, ...(m.names || []), '#' + String(m.number).padStart(4,'0')].join(' ').toLowerCase()
    m.rank = featured.includes(m.id) ? featured.indexOf(m.id) : featured.length
  })
  for (const name of [...new Set(all.map(m => m.category))].sort()) category.add(new Option(name, name))
  $('#saved-count').textContent = saved.size || ''
  placeDownload()
  filter()
  route()
  $('.results').onscroll = ({target}) => {
    if (limit < results.length && target.scrollHeight - target.scrollTop - target.clientHeight < 850) addCards()
  }
  query.oninput = filter
  category.onchange = $('#order').onchange = filter
  for (const id of ['#animated', '#saved']) $(id).onclick = () => { toggle(id); filter() }
  $('#clear').onclick = () => {
    query.value = category.value = ''
    toggle('#animated', false)
    toggle('#saved', false)
    filter()
  }
  $('#bookmark').onclick = () => {
    if (saved.has(model.id)) saved.delete(model.id)
    else saved.add(model.id)
    try { localStorage.setItem('polyinterior.saved', JSON.stringify([...saved])) }
    catch { notice('Bookmarks are available for this session only') }
    updateBookmark()
    if (enabled('#saved')) filter()
  }
  $('#copy').onclick = async () => {
    const url = new URL(path(), location.href).href
    try { await navigator.clipboard.writeText(url); notice('Model link copied') }
    catch { window.prompt('Copy model link', url) }
  }
  detail.onchange = () => open(model)
  $('#camera').onchange = event => {
    caption(event.target)
    toggle('#spin-model', false)
    viewer.spin(false)
    viewer.fit(event.target.value)
  }
  $('#home').onclick = cameraReset
  for (const [i,id] of controls.entries()) $(id).onclick = () => {
    toggle(id)
    if (!i) updateMotion()
    else viewer[['spin', 'wire', 'grid'][i-1]](enabled(id))
  }
  $('#light').onclick = () => { toggle('#light'); updateLight() }
  $('#prev-model').onclick = () => step(-1)
  $('#next-model').onclick = () => step(1)
  $('#back').onclick = back
  $('#expand-view').onclick = () => expand(!document.body.classList.contains('expanded'))
  window.onhashchange = route
  mobile.onchange = () => {
    placeDownload()
    expand(false)
    closeOverlay()
    route()
  }
  window.onkeydown = event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches('input,select')) return
    if (event.key === 'Escape') {
      if (mobile.matches && document.body.classList.contains('open')) back()
      else expand(false)
    }
    if (event.key === '/') { event.preventDefault(); query.focus() }
    if (mobile.matches && !document.body.classList.contains('open')) return
    if (event.key === 'ArrowLeft') step(-1)
    if (event.key === 'ArrowRight') step(1)
  }
}
init().catch(error => {
  console.error(error)
  $('#empty').hidden = false
  $('#empty p').textContent = 'Could not load the catalog. Serve the project over HTTP and try again.'
  $('#clear').textContent = 'Reload'
  $('#clear').onclick = () => location.reload()
})
