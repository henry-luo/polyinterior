import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { pack } from '../src/pack.js'

const url = process.env.BASE_URL || 'http://127.0.0.1:8000/'
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
})
const errors = []
try {
  const page = await browser.newPage({viewport: {width: 1280, height: 820}})
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  page.setDefaultTimeout(30000)
  const text = selector => page.locator(selector).innerText()
  const click = selector => page.locator(selector).click()
  async function ready(file) {
    await page.waitForFunction(name =>
      document.querySelector('#get').download === name &&
      document.querySelector('#stage').className === '' &&
      document.querySelector('#get').href.startsWith('blob:'), file)
  }
  async function download(file) {
    const [d] = await Promise.all([page.waitForEvent('download'), click('#get')])
    assert.equal(d.suggestedFilename(), file)
    const bytes = await readFile(await d.path())
    const expected = await pack(file, name => readFile('models/' + name))
    assert.ok(bytes.equals(expected), file + ' differs from the offline exporter')
  }
  await page.goto(url)
  await ready('chesterfield.lod0.glb')
  assert.equal(await text('#total'), '1,000')
  const canvas = page.locator('canvas')
  const first = await canvas.screenshot()
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2, {steps: 4})
  await page.mouse.up()
  assert.ok(!first.equals(await canvas.screenshot()), 'drag should change the view')
  await click('#wire')
  await click('#floor')
  await click('#spin-model')
  await click('#home')
  assert.equal(await page.locator('#spin-model').getAttribute('aria-pressed'), 'false')
  await click('#wire')
  await click('#floor')
  await click('#expand-view')
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('article').isVisible())
  await click('#animated')
  assert.equal(await text('#total'), '65')
  await click('[data-id="gramophone"]')
  await ready('gramophone.lod0.glb')
  await click('#play-motion')
  const start = await canvas.screenshot()
  await page.waitForTimeout(450)
  assert.ok(!start.equals(await canvas.screenshot()), 'animation should change the frame')
  await page.selectOption('#detail', '1')
  await ready('gramophone.lod1.glb')
  assert.equal(await page.locator('#play-motion').getAttribute('aria-pressed'), 'true')
  await click('#play-motion')
  await download('gramophone.lod1.glb')
  await click('#bookmark')
  await click('#saved')
  assert.equal(await text('#total'), '1')
  await page.reload()
  await ready('gramophone.lod1.glb')
  assert.equal(await page.locator('#bookmark').getAttribute('aria-pressed'), 'true')
  await page.selectOption('#category', 'Chairs')
  assert.equal(await text('#total'), '10')
  await page.selectOption('#order', 'original')
  await click('[data-id="bow-back"]')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await ready('cross-back.lod1.glb')
  await page.fill('#query', 'umbrella')
  assert.equal(await text('#total'), '0')
  await click('#clear')
  await page.fill('#query', 'walking umbrella')
  assert.equal(await text('#total'), '1')
  await click('[data-id="umbrella"]')
  await page.selectOption('#detail', '2')
  await ready('umbrella.lod2.glb')
  assert.equal(await text('#number'), '#1000')
  await download('umbrella.lod2.glb')
  console.log('Desktop interactions and standalone downloads passed')
  await page.setViewportSize({width: 390, height: 820})
  await page.goto(url)
  await page.fill('#query', '狼毫笔')
  await click('[data-id="langhao"]')
  await ready('langhao.lod0.glb')
  assert.ok(await page.locator('#get').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight))
  await click('#back')
  await page.waitForSelector('body:not(.open)')
  await page.fill('#query', 'bow-back')
  await click('[data-id="bow-back"]')
  await ready('bow-back.lod0.glb')
  assert.equal(await text('#number'), '#0001')
  await download('bow-back.lod0.glb')
  assert.deepEqual(errors, [])
  console.log('Mobile search, navigation and download passed')
} finally {
  await browser.close()
}
