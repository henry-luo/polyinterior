// Export standalone GLBs from this clone's models folder.
//   node tools/export.mjs <model-id|all> [0|1|2] [directory] [finish 0-2 or ID]
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MODELS, ROOT, exportGLB, finishIndex, find, source } from '../src/node/library.js'

const [id, lod = '0', folder = 'exports', choice = '0'] = process.argv.slice(2)
const models = id === 'all' ? MODELS : [find(id)].filter(Boolean)
const usable = m => { try { return finishIndex(m, choice) >= 0 } catch { return false } }
if (!models.length || !['0', '1', '2'].includes(lod) || !models.every(usable)) {
  console.error('Usage: node tools/export.mjs <model-id|all> [0|1|2] [directory] [finish 0-2 or ID]')
  process.exit(1)
}
await mkdir(folder, { recursive: true })
const read = source(ROOT)
for (const model of models) {
  const { name, bytes } = await exportGLB(model.id, { level: Number(lod), finish: choice, read })
  await writeFile(join(folder, name), bytes)
}
console.log('Exported', models.length, 'standalone GLB(s) to', folder)
