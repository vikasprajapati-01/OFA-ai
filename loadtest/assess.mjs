// Run from repository root. Supply a local Docker image with matching npm ci dependencies.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { regression, runCapacity } from './capacity.mjs'

const [variant, output] = process.argv.slice(2)
if (!['previous','current','scale','browser','tests'].includes(variant) || !output) throw Error('Specify phase and JSONL file')
const previous = variant === 'previous'
const project = 'ofaperf' + randomUUID().slice(0,8)
const dir = mkdtempSync(join(tmpdir(),'ofa-'))
const deps = process.env.LAB_IMAGE
if (!deps || !/^[a-z0-9_-]+(:[a-z0-9_.-]+)?$/.test(deps)) throw Error('Set LAB_IMAGE to local dependency image')
const exec = (cmd,args,input) => execFileSync(cmd,args,{encoding:'utf8',input,stdio:['pipe','pipe','inherit'],maxBuffer:16e6}).trim()
const docker = (...args) => exec('docker',args)
const record = row => {
  appendFileSync(output,JSON.stringify({variant,...row})+'\n')
  console.log(JSON.stringify(row).slice(0,240))
}
const hash = createHash('sha256').update(readFileSync('backend/package-lock.json')).digest('hex')
const check = docker('run','--pull=never','--rm','--network','none',deps,'sha256sum','package-lock.json')
if (!check.startsWith(hash)) throw Error('Dependency lock mismatch')
const build = (tag,path) => exec('docker',['build','--network=none','--pull=false','-q','-t',tag,'-f','-',path],
  'FROM '+deps+' AS deps\nFROM node:22.24.0-bookworm-slim\nWORKDIR /app\nCOPY --from=deps /app/node_modules ./node_modules\nCOPY . .\nUSER node\nCMD ["node","server.js"]\n')
const client = project+'-client'
const image = previous ? project+'-old' : client
record({project,hash,engine:docker('info','--format','{{.NCPU}} {{.MemTotal}}'),client:build(client,'backend'),time:new Date()})
const file = join(dir,'override.json')
const compose = (...args) => docker('compose','-p',project,'-f','docker-compose.yml','-f',file,...args)
const lab = {LOAD_TEST:'true',LOAD_TEST_SECRET:'lab-secret',NODE_ENV:'test',REDIS_URL:'redis://redis:6379',
  LOCAL_DATABASE_URL:'postgres://postgres:lab@postgres:5432/loadtest',PG_POOL_MAX:'15'}
const environment = {FAKE_AI_FAIL_RATE:'0', FAKE_AI_DELAY_MS:variant==='scale'?'800':'400'}
const services = {app:{image,environment},worker:{image,environment:{...environment}},
  grafana:{environment:{GF_ANALYTICS_REPORTING_ENABLED:'false',GF_ANALYTICS_CHECK_FOR_UPDATES:'false',
    GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES:'false',GF_PLUGINS_PREINSTALL_DISABLED:'true'}}}
const dummy = {CLERK_PUBLISHABLE_KEY:'pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk',CLERK_SECRET_KEY:'sk_test_lab_dummy',
  CLOUDINARY_CLOUD_NAME:'lab',CLOUDINARY_API_KEY:'lab',CLOUDINARY_API_SECRET:'lab',GEMINI_API_KEY:'lab',CLIPDROP_API_KEY:'lab',
  CLERK_TELEMETRY_DISABLED:'1'}
if(variant==='scale') {
  const config = join(dir,'prometheus.yml')
  writeFileSync(config,readFileSync('prometheus/prometheus.yml','utf8').replace('scrape_interval: 5s','scrape_interval: 1s'))
  services.prometheus={volumes:[config.replaceAll('\\','/')+':/etc/prometheus/prometheus.yml:ro']}
  services.postgres={command:['postgres','-c','shared_preload_libraries=pg_stat_statements']}
}
if(previous) {
  exec('git',['archive','-o',join(dir,'old.tar'),'19aa62d','backend','loadtest/schema.sql'])
  exec('tar',['-xf',join(dir,'old.tar'),'-C',dir])
  writeFileSync(join(dir,'backend','.dockerignore'),readFileSync('backend/.dockerignore'))
  record({old:build(image,join(dir,'backend'))})
  for(const name of ['app','worker']) Object.assign(services[name].environment,dummy)
  services.postgres={volumes:['001_operations.sql','schema.sql'].map(name=>
    join(dir,'loadtest','schema.sql').replaceAll('\\','/')+':/docker-entrypoint-initdb.d/'+name+':ro')}
}
const sql = query => compose('exec','-T','postgres','psql','-U','postgres','-d','loadtest','-XAt','-v','ON_ERROR_STOP=1','-c',query)
async function start(apps, cache=true, concurrency=2,monitor=false) {
  Object.assign(services.app.environment,{CACHE_ENABLED:String(cache)})
  if(previous) Object.assign(services.app.environment,{REDIS_URL:cache?lab.REDIS_URL:'',QUEUE_ENABLED:String(cache)})
  services.worker.environment.WORKER_CONCURRENCY=String(concurrency)
  writeFileSync(file,JSON.stringify({services}))
  compose('up','--pull','never','--no-build','-d','--scale','app='+apps,'nginx','worker',...(monitor?['grafana','prometheus']:[]))
  compose('restart','nginx')
  await sleep(1500)
  if(!docker('network','inspect',project+'_isolated','--format','{{.Internal}}').includes('true')) throw Error('Isolation')
  const resp=await fetch('http://127.0.0.1:8080/',{redirect:'error'})
  if(await resp.text()!=='Server Live') throw Error('Wrong target')
  record({apps,cache,concurrency,monitor})
}
function bench(mode,concurrency=2,cache=true) {
  const env={...lab,CACHE_ENABLED:String(cache),...(previous?{LEGACY:'1'}:{})}
  let raw, failure
  try {
    raw=docker('run','--rm','--pull=never','--network',project+'_isolated',...Object.entries(env).flatMap(([k,v])=>['-e',k+'='+v]),
      client,'node','test/benchmark.js',mode,String(concurrency))
  } catch(error) {
    raw=error.stdout||''
    failure=error
  }
  for(const line of raw.split(/\r?\n/)) if(line.startsWith('{')) record(JSON.parse(line))
  if(failure) {
    record({incomplete:mode,exit:failure.status})
    throw failure
  }
}
try {
  if(variant==='tests') {
    writeFileSync(file,JSON.stringify({services}))
    const result=compose('run','--pull','never','--rm','-T','app','npm','test')
    console.log(result)
    record({tests:result.split('\n').filter(x=>/^# (tests|pass|fail|skipped|duration)/.test(x))})
    const conf=join(dir,'dummy.conf')
    writeFileSync(conf,'server { listen 80; location / { proxy_pass http://dummy:3000; } }')
    services.dummy={image,networks:['isolated'],
      command:['node','--input-type=module','-e',`globalThis.fetch=()=>{throw Error('Offline')};
        const {default:app}=await import('./app.js'); app.listen(3000)`],
      environment:{...dummy,CLERK_PUBLISHABLE_KEY:dummy.CLERK_PUBLISHABLE_KEY.replace('pk_test_', 'pk_live_'),
        CLERK_SECRET_KEY:'sk_live_dummy',NODE_ENV:'production',LOAD_TEST:'false',FRONTEND_ORIGIN:'https://example.invalid',
        DATABASE_URL:'postgresql://dummy:dummy@localhost.invalid/db'}}
    services.probe={image:'nginx:alpine',depends_on:['dummy'],networks:['default','isolated'],
      ports:['127.0.0.1:3100:80'],volumes:[conf.replaceAll('\\','/')+':/etc/nginx/conf.d/default.conf:ro']}
    await start(2,true,8)
    compose('up','-d','--pull','never','probe')
    regression(record)
    regression(record,'prod-mode')
    regression(record,'resume',['-e','RATE=2'])
    for(const args of [['node_modules/eslint/bin/eslint.js','.'],['test/browser.mjs'],['test/lab-smoke.mjs'],
      ['--input-type=module','-e',`import {build} from 'vite';await build({envDir:false,build:{write:false},
        define:{'import.meta.env.VITE_CLERK_PUBLISHABLE_KEY':JSON.stringify('pk_test_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk'),
        'import.meta.env.VITE_BASE_URL':JSON.stringify('http://127.0.0.1:8080')}})`]]) {
      execFileSync('node',args,{cwd:'frontend',stdio:'inherit'})
      record({passed:args[0]==='--input-type=module'?'production build':args[0]})
    }
  } else if(variant==='scale') {
    await start(1,true,8,true)
    bench('seed')
    await runCapacity({record,start,sql,compose,project})
  } else if(variant==='browser') {
    const web=join(dir,'www')
    mkdirSync(web)
    const conf=join(dir,'static.conf')
    writeFileSync(conf,`server {
      listen 80;
      root /usr/share/nginx/html;
      gzip on;
      gzip_types application/javascript text/css;
      location / { try_files $uri /index.html; }
      location /api/ {
        proxy_set_header Authorization "";
        proxy_set_header X-Load-Test-Secret lab-secret;
        proxy_set_header X-Load-Test-User loadtest_bench;
        proxy_set_header X-Load-Test-Plan free;
        proxy_pass http://nginx;
      }
    }`)
    services.web={image:'nginx:alpine',ports:['127.0.0.1:5188:80'],depends_on:['nginx'],
      volumes:[web.replaceAll('\\','/')+':/usr/share/nginx/html:ro',conf.replaceAll('\\','/')+':/etc/nginx/conf.d/default.conf:ro']}
    await start(2,true,8)
    bench('seed')
    compose('up','-d','--no-deps','--pull','never','web')
    execFileSync('node',['test/perf.mjs',resolve(output),web],{cwd:'frontend',stdio:'inherit'})
  } else {
    await start(1)
    bench(previous?'seed':'query')
    bench('history')
    await start(2)
    bench('history')
    await start(2,false)
    bench('history',2,false)
    await start(2)
    bench('sync')
    bench('queue')
    await start(2,true,8)
    bench('queue',8)
    record({beforeSteady:Number(sql("SELECT count(*) FROM creations WHERE user_id LIKE 'loadtest_write_%' AND length(content)>0"))})
    bench('steady',8)
    const saved=Number(sql("SELECT count(*) FROM creations WHERE user_id LIKE 'loadtest_write_%' AND length(content)>0"))
    const receipts=previous?null:Number(sql("SELECT count(*) FROM operations o JOIN creations c ON o.id=c.operation_id AND o.user_id=c.user_id WHERE o.state='completed' AND NOT o.charged"))
    const usage=Number(sql('SELECT coalesce(sum(free_usage),0) FROM user_usage'))
    record({saved,receipts,usage})
    if(saved!==482 || usage || (!previous && receipts!==saved)) throw Error('Accounting mismatch')
  }
} finally {
  compose('down','--timeout','12')
}
