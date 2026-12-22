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
let count = 0
const warnings = new Set()
for (const model of models) {
  await read('shadows/' + model.id + '.png')
  const image = await read('previews/' + model.id + '.webp')
  assert.equal(image.toString('ascii', 8, 12), 'WEBP')
  assert.equal(model.levels.length, 3)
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
    if (++count % 300 === 0) console.log(count, 'GLBs validated')
  }
}
assert.equal(checked.size, hashes.size)
console.log(checked.size, 'source files checked. Warning codes:', [...warnings])
