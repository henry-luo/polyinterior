import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import validator from 'gltf-validator'
import { pack } from '../src/pack.js'

const models = JSON.parse(await readFile('catalog.json'))
assert.equal(new Set(models.map(m => m.id)).size, models.length)
assert.equal(models.length, 1001)
assert.equal(models[0].id, 'bow-back')
assert.equal(models[999].id, 'umbrella')
assert.equal(models[1000].id, 'dress-watch')
assert.equal(new Set(models.map(m => m.category)).size, 101)
assert.equal(models.filter(m => m.animated).length, 66)
const hashes = new Map((await readFile('SHA256SUMS', 'utf8')).trim().split('\n').map(line => line.split('  ').reverse()))
const checked = new Set()
async function read(file) {
  const bytes = await readFile(file)
  if (!checked.has(file)) {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes.get(file), file)
    checked.add(file)
  }
  return bytes
}
await read('catalog.json')
const menu = JSON.parse(await read('finishes.json'))
// Lamps: glowing and clear materials, lens positions in millimetres, and a joint for swinging lanterns.
const lamps = JSON.parse(await read('lighting.json'))
const KELVIN = [1800, 2200, 2700, 3000, 3500, 4000, 5000, 6500]
assert.equal(Object.keys(lamps).length, 55)
for (const [id, lamp] of Object.entries(lamps)) {
  const model = models.find(m => m.id === id)
  assert.ok(model, id)
  assert.ok(['table', 'drop', 'wall', 'up', 'front', 'right'].includes(lamp.mount), id)
  assert.ok(KELVIN.includes(lamp.kelvin) && lamp.output > 0 && lamp.ports.length, id)
  assert.ok(lamp.ports.every(p => p.length === (lamp.halfAngle == null ? 3 : 6)), id)
  assert.ok(lamp.emit.length || lamp.flame, id)
}
let count = 0
const warnings = new Set()
for (const model of models) {
  await read('shadows/' + model.id + '.png')
  const image = await read('previews/' + model.id + '.webp')
  assert.equal(image.toString('ascii', 8, 12), 'WEBP')
  assert.equal(model.levels.length, 3)
  assert.equal(new Set(model.finishes).size, 3, model.id)
  assert.ok(model.finishes.every(key => menu[key]), model.id)
  for (const [i, level] of model.levels.entries()) {
    const name = model.id + '.lod' + i + '.glb'
    const packed = await pack(name, file => read('models/' + file))
    const doc = JSON.parse(new TextDecoder().decode(packed.subarray(20, 20 + new DataView(packed.buffer).getUint32(12, true))))
    assert.ok(doc.buffers.every(b => !b.uri) && (doc.images || []).every(b => !b.uri && b.mimeType === 'image/png'))
    assert.equal(Boolean(doc.animations?.length), model.animated, name)
    const triangles = doc.meshes.flatMap(m => m.primitives).reduce((n, p) => n + doc.accessors[p.indices].count / 3, 0)
    assert.equal(triangles, level.triangles, name)
    const { issues } = await validator.validateBytes(packed, { uri: name, maxIssues: 0 })
    assert.equal(issues.numErrors, 0, name + JSON.stringify(issues.messages.filter(m => m.severity === 0).slice(0, 3)))
    issues.messages.filter(m => m.severity === 1).forEach(m => warnings.add(m.code))
    const lamp = lamps[model.id]
    if (lamp && i === 0) {
      assert.ok(lamp.emit.every(k => doc.materials.some(m => m.name === k)), name + ' glow')
      if (lamp.joint != null) assert.ok(doc.nodes[lamp.joint]?.name === 'pivot', name + ' joint')
    }
    if (++count % 300 === 0) console.log(count, 'GLBs validated')
  }
  // The alternate finishes are applied while packing; validate them at the mobile level.
  for (const key of model.finishes.slice(1)) {
    const name = model.id + '.lod2.glb'
    const packed = await pack(name, file => read('models/' + file), { material: model.finishes[0], name: key, ...menu[key] })
    const doc = JSON.parse(new TextDecoder().decode(packed.subarray(20, 20 + new DataView(packed.buffer).getUint32(12, true))))
    assert.ok(doc.materials.some(m => m.name === key), name + ' ' + key)
    const { issues } = await validator.validateBytes(packed, { uri: name, maxIssues: 0 })
    assert.equal(issues.numErrors, 0, name + ' ' + key)
  }
}
assert.equal(checked.size, hashes.size)
console.log(checked.size, 'source files checked. Warning codes:', [...warnings])
