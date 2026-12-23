// Keep one copy of each texture in the library. Produce a portable, single-buffer
// GLB at the edge, without passing geometry or animations through a scene exporter.
const align = n => (n + 3) & ~3
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942

const GLASS = ['KHR_materials_transmission', 'KHR_materials_ior', 'KHR_materials_volume']

// Texture references anywhere in a material, including its extensions.
function references(node, found = []) {
  for (const [key, value] of Object.entries(node)) {
    if (value && typeof value === 'object') {
      if (key.endsWith('Texture') && Number.isInteger(value.index)) found.push(value)
      else references(value, found)
    }
  }
  return found
}

// A model's switchable surface is the material named after its first finish.
// Apply another finish to it with the same rules the source models were baked with.
export function refinish(doc, finish) {
  const color = [1, 3, 5].map(i => (parseInt(finish.color.slice(i, i + 2), 16) / 255) ** 2.2)
  const texture = (uri, like) => {
    let source = doc.images.findIndex(image => image.uri === uri)
    if (source < 0) source = doc.images.push({ uri }) - 1
    const index = doc.textures.findIndex(t => t.source === source && t.sampler === like.sampler)
    return index < 0 ? doc.textures.push({ ...like, source }) - 1 : index
  }
  let count = 0
  for (const material of doc.materials ?? []) {
    if (material.name !== finish.material) continue
    count++
    const pbr = material.pbrMetallicRoughness ??= {}
    const base = pbr.baseColorFactor ?? [1, 1, 1, 1]
    if (material.emissiveFactor) {
      // Glowing shades emit a fixed share of their colour.
      const c = base.indexOf(Math.max(...base.slice(0, 3)))
      const share = base[c] > 0 ? material.emissiveFactor[c] / base[c] : 0
      material.emissiveFactor = color.map(v => v * share)
    }
    material.name = finish.name
    pbr.baseColorFactor = [...color, base[3]]
    pbr.metallicFactor = finish.metalness
    pbr.roughnessFactor = finish.roughness
    for (const [holder, slot, map] of [[pbr, 'baseColorTexture', 'colour'], [pbr, 'metallicRoughnessTexture', 'orm'], [material, 'normalTexture', 'normal']]) {
      if (holder[slot]) holder[slot].index = texture(finish.surface + '-' + map + '.png', doc.textures[holder[slot].index])
    }
    const extensions = material.extensions ?? {}
    if (finish.transmission > 0) {
      extensions.KHR_materials_transmission = { transmissionFactor: finish.transmission }
      extensions.KHR_materials_ior ??= { ior: 1.51 }
      extensions.KHR_materials_volume ??= { thicknessFactor: 0.004 }
    } else {
      for (const key of GLASS) delete extensions[key]
    }
    if (Object.keys(extensions).length) material.extensions = extensions
    else delete material.extensions
  }
  if (!count) throw new Error('No ' + finish.material + ' material to refinish')
  // Drop maps the new finish no longer uses and keep extensionsUsed accurate.
  const refs = doc.materials.flatMap(m => references(m))
  const textures = [...new Set(refs.map(r => r.index))].sort((a, b) => a - b)
  const images = [...new Set(textures.map(i => doc.textures[i].source))].sort((a, b) => a - b)
  for (const r of refs) r.index = textures.indexOf(r.index)
  doc.textures = textures.map(i => ({ ...doc.textures[i], source: images.indexOf(doc.textures[i].source) }))
  doc.images = images.map(i => doc.images[i])
  const used = new Set([...(doc.extensionsUsed ?? []).filter(e => !GLASS.includes(e)),
    ...doc.materials.flatMap(m => Object.keys(m.extensions ?? {}))])
  if (used.size) doc.extensionsUsed = [...used]
  else delete doc.extensionsUsed
  return doc
}

// Pass a finish ({material, name, color, metalness, roughness, surface, transmission})
// to export a model in one of its alternate finishes.
export async function pack(name, read, finish) {
  const raw = await read(name)
  const header = new DataView(raw.buffer, raw.byteOffset, raw.length)
  const bin = 20 + header.getUint32(12, true)
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== raw.length || header.getUint32(16, true) !== JSON_CHUNK ||
      header.getUint32(bin + 4, true) !== BIN_CHUNK || bin + 8 + header.getUint32(bin, true) !== raw.length) {
    throw new Error('Invalid GLB: ' + name)
  }
  const doc = JSON.parse(new TextDecoder().decode(raw.subarray(20, bin)))
  if (finish) refinish(doc, finish)
  const images = doc.images ?? []
  const pixels = await Promise.all(images.map(async image => {
    if (!/^[a-zA-Z0-9_-]+\.png$/.test(image.uri)) throw new Error('Unexpected texture path')
    const data = await read(image.uri)
    if (data[0] !== 137 || data[1] !== 80 || data[2] !== 78 || data[3] !== 71) {
      throw new Error('Invalid PNG: ' + image.uri)
    }
    return data
  }))
  const geometry = raw.subarray(bin + 8)
  let length = geometry.length
  for (const [i, data] of pixels.entries()) {
    const view = { buffer: 0, byteOffset: length, byteLength: data.length }
    images[i] = { bufferView: doc.bufferViews.length, mimeType: 'image/png' }
    doc.bufferViews.push(view)
    length += align(data.length)
  }
  doc.buffers[0].byteLength = length
  const json = new TextEncoder().encode(JSON.stringify(doc))
  const start = 28 + align(json.length)
  const result = new Uint8Array(start + length)
  result.set(raw.subarray(0, 8))
  const out = new DataView(result.buffer)
  out.setUint32(8, result.length, true)
  out.setUint32(12, align(json.length), true)
  out.setUint32(16, JSON_CHUNK, true)
  result.set(json, 20)
  result.fill(32, 20 + json.length, start - 8)
  out.setUint32(start - 8, length, true)
  out.setUint32(start - 4, BIN_CHUNK, true)
  result.set(geometry, start)
  for (const [i, data] of pixels.entries()) {
    result.set(data, start + doc.bufferViews[images[i].bufferView].byteOffset)
  }
  return result
}
