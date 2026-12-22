// Keep one copy of each texture in the library. Produce a portable, single-buffer
// GLB at the edge, without passing geometry or animations through a scene exporter.
const align = n => (n + 3) & ~3
const JSON_CHUNK = 0x4e4f534a
const BIN_CHUNK = 0x004e4942

export async function pack(name, read) {
  const raw = await read(name)
  const header = new DataView(raw.buffer, raw.byteOffset, raw.length)
  const bin = 20 + header.getUint32(12, true)
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== raw.length || header.getUint32(16, true) !== JSON_CHUNK ||
      header.getUint32(bin + 4, true) !== BIN_CHUNK || bin + 8 + header.getUint32(bin, true) !== raw.length) {
    throw new Error('Invalid GLB: ' + name)
  }
  const doc = JSON.parse(new TextDecoder().decode(raw.subarray(20, bin)))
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
