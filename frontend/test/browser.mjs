import { createServer } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const server = await createServer({
  envDir:false,
  define: {
    'import.meta.env.VITE_BASE_URL':JSON.stringify('http://127.0.0.1:5189'),
    'import.meta.env.VITE_QUEUE_ENABLED':JSON.stringify('true')
  },
  resolve:{alias:{'@clerk/react':fileURLToPath(new URL('./clerk.jsx',import.meta.url))}},
  server:{port:5189,strictPort:true,host:'127.0.0.1'},
})
const origin = 'http://127.0.0.1:5189'
let browser
try {
  await server.listen()
  browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH})
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error' && !m.text().includes('Failed to load resource')) errors.push(m.text())})
  page.on('response',r=>{if(r.status()>=400 && !r.url().includes('/api/')) errors.push(r.status())})
  let plan='free', used=2, historyReads=0, usageReads=0, detailReads=0, pageCount=1, historyUnavailable=false
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  let posts=0, polls=0, requestKey, usageUnavailable=false
  await page.route('**/*', route=>{
    const req=route.request()
    const url=new URL(req.url())
    if (url.origin !== origin) {
      errors.push('Unexpected remote origin')
      return route.abort()
    }
    if (!url.pathname.startsWith('/api/')) return route.continue()
    let json={success:true}
    if (req.headers().authorization!=='Bearer synthetic') errors.push('missing auth')
    if (url.pathname.endsWith('usage')) {
      usageReads++
      if (usageUnavailable) return route.fulfill({status:503,json:{success:false}})
      Object.assign(json,{plan,used,limit:10})
    }
    if (url.pathname.endsWith('creations')) {
      historyReads++
      if(historyUnavailable) return route.fulfill({status:503,json:{success:false,message:'History unavailable'}})
      const offset=Number(url.searchParams.get('offset'))
      Object.assign(json,{total:pageCount,creations:Array.from({length:Math.min(50,pageCount-offset)},(_,i)=>({
        id:offset+i+1,type:'article',prompt:offset+i ? 'Draft '+(offset+i+1) : 'A short history of garden design',created_at:'2026-01-05'
      }))})
    }
    if (url.pathname.endsWith('creation/1')) {detailReads++;json.content='Saved example'}
    if (req.method()==='POST') {
      posts++
      const key=req.headers()['idempotency-key']
      assert.ok(key)
      if(posts===1) {requestKey=key;return route.abort()}
      if(posts===2) {
        assert.equal(requestKey,key)
        return route.fulfill({status:502,body:'Upstream response lost'})
      }
      if(posts===3) assert.equal(requestKey,key)
      if(url.pathname.includes('queue')) json.jobId='sample'
      else json.data=url.pathname.includes('image') ? png : '**Sample article**'
    }
    if (url.pathname.includes('/jobs/')) {
      json.state=++polls===1 ? 'active' : 'completed'
      json.data='Finished job'
    }
    return route.fulfill({json,status:json.jobId ? 202 : 200})
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  for (const width of [375,390,768,1024,1440]) {
    await page.setViewportSize({width,height:900})
    for (const path of ['/','/plans','/missing','/ai','/ai/generate-article','/ai/blog-title','/ai/generate-image','/ai/remove-bg','/ai/remove-object','/ai/review-resume']) {
      historyReads=usageReads=detailReads=0
      await page.goto(origin+path)
      await page.locator('h1').first().waitFor()
      if(path.startsWith('/ai')) {
        await page.getByText('8 of 10 generations left').waitFor({state:'attached'})
        assert.equal(usageReads,1)
      }
      if(path==='/plans') await page.getByText('Test pricing').waitFor()
      if(path==='/missing') await page.getByText(/404/).waitFor()
      await page.evaluate(()=>document.fonts.ready)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), path+' overflows '+width)
      if (process.env.OFA_SCREENSHOTS) await page.screenshot({path:join(tmpdir(), 'ofa-'+width+path.replaceAll('/','-')+'.png')})
      if(path==='/') {
        assert.deepEqual(await page.locator('.tools a').evaluateAll(links=>links.map(link=>link.pathname)),
          ['/ai/generate-article','/ai/blog-title','/ai/generate-image','/ai/remove-bg','/ai/remove-object','/ai/review-resume'])
        await button('Watch demo').click()
        await button('Next').click()
        await button('Back').click()
        await button('Next').click()
        await button('Next').click()
        await page.getByText('Try a headline').waitFor()
        await page.keyboard.press('Escape')
      }
      if(path==='/ai') {
        const entry=page.getByText('A short history of garden design')
        await entry.waitFor()
        assert.equal(detailReads,0)
        await entry.click()
        await page.getByText('Saved example').waitFor()
        await entry.click()
        await entry.click()
        await page.getByText('Saved example').waitFor()
        assert.equal(detailReads,1)
        assert.equal(historyReads,1)
        if(width<960) {
          await button('Toggle navigation').click()
          await page.getByText('8 of 10 generations left').waitFor()
          await button('Toggle navigation').click()
        }
      }
      if (path.endsWith('remove-bg')) assert.ok(await button('Remove background').isDisabled())
    }
    console.log(width+'px — ten routes and walkthrough passed with fixtures')
  }
  await page.goto(origin+'/ai/generate-article')
  assert.ok(await button('Write article').isDisabled())
  await button('Use example').click()
  await button('Write article').click()
  await button('Retry').click()
  await button('Retry').click()
  await page.getByText('Sample article').waitFor()
  await page.getByRole('checkbox').check()
  await button('Write article').click()
  await page.getByText('Generating…').waitFor()
  await page.getByText('Finished job').waitFor()
  assert.equal(posts,4)
  pageCount=51
  await page.goto(origin+'/ai')
  await button('Next').click()
  await page.getByText('Draft 51',{exact:true}).waitFor()
  await button('Previous').click()
  await page.getByText('A short history of garden design').waitFor()
  historyUnavailable=true
  await button('Refresh').click()
  await page.getByText('History unavailable').waitFor()
  historyUnavailable=false
  pageCount=0
  await button('Retry').click()
  await page.getByText('Nothing saved yet').waitFor()
  used=10
  await page.goto(origin+'/ai/blog-title')
  await page.getByText(/Free quota used/).click()
  await page.getByText('Test pricing').waitFor()
  page.once('dialog',async dialog=>{assert.equal(dialog.message(),'Test profile');await dialog.dismiss()})
  await button('Manage subscription').click()
  plan='premium'
  usageUnavailable=true
  await page.goto(origin+'/ai/review-resume')
  await button('Plan unavailable · Retry').waitFor()
  assert.ok(await page.getByLabel('Resume PDF').isDisabled())
  usageUnavailable=false
  await button('Plan unavailable · Retry').click()
  await page.getByText('Premium plan').waitFor({state:'attached'})
  assert.ok(await page.getByLabel('Resume PDF').isEnabled())
  await page.context().grantPermissions(['clipboard-read','clipboard-write'])
  for(const [slug,action] of [['blog-title','Generate titles'],['generate-image','Create image'],
    ['remove-bg','Remove background'],['remove-object','Remove object'],['review-resume','Review resume']]){
    await page.goto(origin+'/ai/'+slug)
    await page.getByText('Premium plan').waitFor({state:'attached'})
    const image=slug.includes('image')||slug.startsWith('remove')
    const input=page.locator('input[type=file]')
    if(await input.count()){
      await input.setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from('bad')})
      await page.getByText('Check the file type and size.').waitFor()
      if(slug==='remove-bg') {
        const transfer=await page.evaluateHandle(data=>{
          const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
          const drop=new DataTransfer()
          drop.items.add(new File([bytes],'dropped.png',{type:'image/png'}))
          return drop
        },png.split(',')[1])
        await page.locator('.drop').dispatchEvent('drop',{dataTransfer:transfer})
        await transfer.dispose()
      } else await input.setInputFiles(image ? {name:'test.png',mimeType:'image/png',buffer:Buffer.from(png.split(',')[1],'base64')} :
        {name:'test.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-demo')})
      if(image) await page.getByAltText('Selected image').waitFor()
    }
    if(await button('Use example').count()) await button('Use example').click()
    if(await page.locator('select').count()) await page.locator('select').selectOption({index:1})
    await button(action).click()
    if (image) {
      await page.getByAltText('Generated result').waitFor()
      const download=page.waitForEvent('download')
      await button('Download').click()
      assert.equal((await download).suggestedFilename(),'ofa-image.png')
    } else {
      await button('Copy').click()
      await page.getByText('Copied',{exact:true}).waitFor()
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'**Sample article**')
    }
  }
  assert.equal(posts,9)
  await button('Use dark theme').click()
  await page.waitForSelector('html[data-theme=dark]')
  if (process.env.OFA_SCREENSHOTS) await page.screenshot({path:join(tmpdir(),'ofa-dark.png')})
  for (const path of ['/login', '/ai', '/ai/blog-title']) {
    await page.goto(origin+path+'?guest')
    const login = page.getByText('Test login')
    const destination = path==='/login' ? '/ai' : path
    assert.equal(await login.getAttribute('data-destination'),destination)
    assert.equal(await login.getAttribute('data-combined'),'false')
    assert.equal(await login.getAttribute('data-transfer'),'false')
    const signup = new URL(await login.getAttribute('data-signup'),origin)
    assert.equal(signup.origin,origin)
    assert.equal(signup.pathname,'/sign-up')
    signup.searchParams.set('guest','')
    await page.goto(signup.href)
    const registration = page.getByText('Test registration')
    assert.equal(await registration.getAttribute('data-destination'),destination)
    assert.equal(await registration.getAttribute('data-login'),destination==='/ai' ? '/login' : destination)
  }
  await page.goto(origin+'/login')
  await page.waitForURL(origin+'/ai')
  await page.goto(origin+'/sign-up?tool=blog-title')
  await page.waitForURL(origin+'/ai/blog-title')
  await page.goto(origin+'/sign-up?tool=https://example.invalid')
  await page.waitForURL(origin+'/ai')
  await page.goto(origin+'/ai?unavailable')
  await button('Retry').waitFor()
  assert.equal(await page.locator('.skeleton').count(),0)
  await page.goto(origin+'/plans?unavailable')
  await button('Reload plans').waitFor()
  assert.equal(await page.getByText('Test pricing').count(),0)
  for (const path of ['/?billing-off&guest','/plans?billing-off','/plans?free-only']) {
    await page.goto(origin+path)
    const plans = page.locator('#plans')
    await plans.getByText('Upgrades are currently unavailable.').waitFor()
    assert.equal(await plans.getByRole('listitem').count(),6)
    assert.equal(await plans.getByText('Test pricing').count(),0)
    assert.equal(await plans.getByRole('alert').count(),0)
    assert.equal(await button('Manage subscription').count(),path.includes('free-only') ? 1 : 0)
    const name = path.includes('guest') ? 'Sign in to start' : 'Open workspace'
    assert.equal(await plans.getByRole('link',{name}).getAttribute('href'),'/ai')
  }
  assert.deepEqual(errors,[])
  console.log('Generation, lost-response retry, queue polling, theme and guest sign-in passed')
} finally {
  await browser?.close()
  await server.close()
}
