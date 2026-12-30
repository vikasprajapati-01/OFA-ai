// Called by loadtest/assess.mjs browser. No .env, real login or external browser traffic.
import {execFileSync} from 'node:child_process'
import {appendFileSync,cpSync,mkdtempSync,symlinkSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {gzipSync} from 'node:zlib'
import {build} from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import {chromium} from 'playwright'

const [file,web]=process.argv.slice(2)
const origin='http://127.0.0.1:5188'
if(web!=='build' && (!web || !resolve(web).startsWith(resolve(tmpdir())+ (process.platform==='win32'?'\\':'/')) || !web.endsWith('www'))) throw Error('Use isolated Docker harness')
const frontend=process.cwd()
const temp=mkdtempSync(join(tmpdir(),'ofa-ui-'))
const archive=join(temp,'old.tar')
const legacy=join(temp,'frontend')
execFileSync('git',['archive','-o',archive,'19aa62d','frontend'],{cwd:resolve('..')})
execFileSync('tar',['-xf',archive,'-C',temp])
symlinkSync(resolve('node_modules'),join(legacy,'node_modules'),'junction')
const variants=process.env.OPTIMIZED ? ['viewport'] : ['previous','current','optimized','preload','viewport']
const before=join(temp,'before')
const split=join(temp,'split')
if(variants.includes('current')) {
  for(const name of ['src','public','index.html','package.json'])
    cpSync(join(frontend,name),join(before,name),{recursive:true})
  symlinkSync(resolve('node_modules'),join(before,'node_modules'),'junction')
  execFileSync('git',['apply','--ignore-space-change',resolve('../loadtest/dashboard-before.patch')],{cwd:before})
  for(const name of ['src','public','index.html','package.json'])
    cpSync(join(frontend,name),join(split,name),{recursive:true})
  symlinkSync(resolve('node_modules'),join(split,'node_modules'),'junction')
  for(const name of ['index.html','src/index.css']) cpSync(join(before,name),join(split,name))
}
const browser=web==='build'?null:await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const record=row=>{appendFileSync(file,JSON.stringify(row)+'\n'); console.log(JSON.stringify(row).slice(0,220))}
try {
  for(const variant of variants) {
    process.chdir({previous:legacy,current:before,optimized:split,preload:frontend,viewport:frontend}[variant])
    for(const synthetic of [false,true]) {
      const {output}=await build({
        configFile:false,envDir:false,logLevel:'error',plugins:[react(),tailwindcss(),variant==='preload'&&{
          name:'all-screen-preload',transformIndexHtml:html=>html.replace(' media="(min-width: 961px)"','')
        }],
        define:{'import.meta.env.VITE_BASE_URL':JSON.stringify(origin),
          'import.meta.env.VITE_CLERK_PUBLISHABLE_KEY':JSON.stringify('pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk')},
        resolve:{alias:synthetic?{'@clerk/react':join(frontend,'test','clerk.jsx')}:{}},
        build:{write:synthetic,outDir:join(temp,variant),emptyOutDir:false}
      })
      const chunks=output.filter(c=>c.type==='chunk').map(c=>({name:c.fileName,entry:c.isEntry,
        bytes:Buffer.byteLength(c.code),gzip:gzipSync(c.code).length,imports:c.imports,dynamic:c.dynamicImports}))
      record({variant,mode:'build',synthetic,chunks})
    }
    if(!browser) continue
    cpSync(join(temp,variant),web,{recursive:true})
    for(let trial=0;trial<=3;trial++) for(const mobile of [false,true]) for(const path of ['/','/ai']) {
      const context=await browser.newContext({serviceWorkers:'block',isMobile:mobile,hasTouch:mobile,
        viewport:mobile?{width:390,height:844}:{width:1440,height:900},deviceScaleFactor:mobile?2:1})
      const page=await context.newPage()
      const blocked=[],errors=[]
      await page.route('**/*',route=>{
        const url=new URL(route.request().url())
        if(url.origin===origin) return route.continue()
        blocked.push(url.hostname)
        return route.abort()
      })
      page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
      page.on('response',r=>{if(r.status()>=400) errors.push(r.status())})
      if(mobile) {
        const cdp=await context.newCDPSession(page)
        await cdp.send('Emulation.setCPUThrottlingRate',{rate:4})
        await cdp.send('Network.enable')
        await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:40,
          downloadThroughput:625000,uploadThroughput:200000})
      }
      await page.addInitScript(()=>{
        const m=window.perf={cls:0,lcp:0,tasks:[],shifts:[]}
        let last=-Infinity,first=0,score=0
        function on(type,cb){new PerformanceObserver(list=>list.getEntries().forEach(cb)).observe({type,buffered:true})}
        on('largest-contentful-paint',e=>{m.lcp=e.startTime;m.element=e.element?.tagName})
        on('layout-shift',e=>{
          if(e.hadRecentInput) return
          if(e.value>.005) m.shifts.push([e.value,e.sources.map(s=>[s.node?.parentElement?.className?.toString(),s.previousRect.y,s.currentRect.y])])
          if(e.startTime-last>=1000 || e.startTime-first>=5000){score=0;first=e.startTime}
          last=e.startTime;score+=e.value;m.cls=Math.max(m.cls,score)
        })
        on('longtask',e=>m.tasks.push([e.startTime,e.duration]))
        new MutationObserver(()=>{
          if(!m.ready && (location.pathname==='/'?document.querySelector('h1'):document.body?.innerText.includes('Topic 1')))
            m.ready=performance.now()
        }).observe(document,{childList:true,subtree:true})
      })
      await page.goto(origin+path)
      await page.waitForFunction(()=>window.perf.ready,null,{timeout:10000})
      await page.evaluate(()=>document.fonts.ready)
      await page.waitForTimeout(800)
      const result=await page.evaluate(()=>{
        const {ready,lcp,cls,element,tasks}=window.perf
        const fcp=performance.getEntriesByName('first-contentful-paint')[0]?.startTime
        const resources=performance.getEntriesByType('resource').map(r=>[new URL(r.name).pathname,r.encodedBodySize,r.decodedBodySize,Math.round(r.duration)])
        const nav=performance.getEntriesByType('navigation')[0]
        return {ready,lcp,cls,element,fcp,load:nav.loadEventEnd,shifts:window.perf.shifts,
          blockingMs:tasks.reduce((n,[s,d])=>n+Math.max(0,s+d-Math.max(s,fcp)-50),0),tasks,
          jsBytes:resources.filter(([p])=>p.endsWith('.js')).reduce((n,r)=>n+r[2],0),
          resources,overflow:document.documentElement.scrollWidth>innerWidth}
      })
      if(path==='/ai' && variant!=='previous') {
        const start=await page.evaluate(()=>performance.now())
        await page.locator('.entry').first().click()
        await page.locator('.markdown').waitFor()
        result.expandMs=await page.evaluate(t=>performance.now()-t,start)
      }
      record({variant,mode:'browser',chromium:browser.version(),trial,mobile,path,...result,blocked,errors})
      if(errors.length || !result.lcp) throw Error('Invalid render')
      await context.close()
    }
  }
} finally { await browser?.close() }
