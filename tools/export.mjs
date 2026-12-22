import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pack } from '../src/pack.js'

const [id, lod = '0', folder = 'exports'] = process.argv.slice(2)
const catalog = JSON.parse(await readFile(new URL('../catalog.json', import.meta.url)))
const models = catalog.filter(m => id === 'all' || id === m.id)
if (!models.length || !['0', '1', '2'].includes(lod)) {
  console.error('Usage: node tools/export.mjs <model-id|all> [0|1|2] [directory]')
  process.exit(1)
}
await mkdir(folder, {recursive: true})
for (const model of models) {
  const name = model.id + '.lod' + lod + '.glb'
  const bytes = await pack(name, file => readFile(new URL('../models/' + file, import.meta.url)))
  await writeFile(join(folder, name), bytes)
}
console.log('Exported', models.length, 'standalone GLB(s) to', folder)
