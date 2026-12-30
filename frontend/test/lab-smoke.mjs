import { chromium } from 'playwright'
import { startLab } from './lab.mjs'
import assert from 'node:assert/strict'

process.env.LAB_PLAN = 'premium'
const server = await startLab()
let browser
try {
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  await page.route('**/*', r => new URL(r.request().url()).origin==='http://127.0.0.1:5190' ? r.continue() : r.abort())
  await page.goto('http://127.0.0.1:5190/ai/generate-article')
  await page.getByText('Use example').click()
  await page.getByRole('checkbox').check()
  await page.getByText('Write article',{exact:true}).click()
  await page.getByText('Copy',{exact:true}).waitFor()
  await page.getByText('Overview',{exact:true}).click()
  await page.locator('.entry').first().click()
  await page.getByText('Copy',{exact:true}).waitFor()
  await page.getByText('Rename').click()
  await page.getByLabel('Creation title').fill('Synthetic lab creation')
  await page.getByText('Save',{exact:true}).click()
  await page.getByText('Synthetic lab creation',{exact:true}).first().click()
  page.once('dialog', d => d.accept())
  await page.getByText('Delete',{exact:true}).click()
  await page.getByText('Synthetic lab creation',{exact:true}).waitFor({state:'detached'})
  await page.getByRole('link',{name:'Image studio',exact:true}).first().click()
  await page.getByText('Use example').click()
  await page.getByText('Create image',{exact:true}).click()
  await page.getByAltText('Generated result').waitFor()
  assert.ok(await page.locator('.output').evaluate(img=>img.decode().then(()=>img.naturalWidth>0)))
  console.log('Compose browser smoke passed — queue, history, rename, delete and simulated image')
} finally {
  await browser?.close()
  await server.close()
}
