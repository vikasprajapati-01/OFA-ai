import { execFileSync, spawn } from 'node:child_process'
import { freemem } from 'node:os'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

const base = 'http://127.0.0.1:8080'
const k6 = ['run','--quiet','--no-usage-report','--include-system-env-vars=false','-e','SECRET=lab-secret']
async function json(port,path) {
  const response = await fetch('http://127.0.0.1:'+port+path,{redirect:'error',signal:AbortSignal.timeout(5000)})
  if(!response.ok) throw Error(path+' '+response.status)
  return response.json()
}
const query = async expr => (await json(9090,'/api/v1/query?query='+encodeURIComponent(expr))).data.result
const round = n=>+n.toFixed(3)
const free = ()=>Math.round(freemem()/1048576)

async function samples(seconds,apps) {
  const metrics = await query('{job="ofa-app",__name__=~"process_cpu_seconds_total|process_resident_memory_bytes|nodejs_eventloop_lag_p99_seconds|db_pool_connections|ofa_events_total"}['+seconds+'s]')
  const hosts = metrics.filter(m=>m.metric.__name__==='process_cpu_seconds_total')
  if(hosts.length!==apps) throw Error('Check Prometheus targets')
  return hosts.map(({metric:{instance}})=>{
    const series=(name,label={})=>metrics.find(m=>m.metric.instance===instance && m.metric.__name__===name &&
      Object.keys(label).every(k=>m.metric[k]===label[k]))?.values.map(([t,v])=>[t,Number(v)])||[]
    const delta=s=>s.length?s.at(-1)[1]-s[0][1]:0
    const peak=s=>Math.max(0,...s.map(x=>x[1]))
    const pool=state=>series('db_pool_connections',{state})
    const cpu=series('process_cpu_seconds_total')
    const rss=series('process_resident_memory_bytes')
    const idle=new Map(pool('idle'))
    return {instance,n:cpu.length,cores:round(delta(cpu)/(cpu.at(-1)[0]-cpu[0][0])),
      rssPeak:round(peak(rss)/1048576),rssDelta:round(delta(rss)/1048576),
      loopP99PeakMs:round(peak(series('nodejs_eventloop_lag_p99_seconds'))*1000),
      poolBusy:peak(pool('total').map(([t,n])=>[t,n-idle.get(t)])),poolWaiting:peak(pool('waiting')),
      hits:delta(series('ofa_events_total',{event:'cache_hit'})),misses:delta(series('ofa_events_total',{event:'cache_miss'}))}
  })
}
export function regression(record,script='smoke',extra=[]) {
  const url = script==='prod-mode'?'http://127.0.0.1:3100':base
  const out=execFileSync('k6',[...k6,'-e','BASE_URL='+url,...extra,'loadtest/'+script+'.js'],{encoding:'utf8',stdio:['ignore','pipe','inherit']})
  record({script,summary:out.trim().split('\n').map(l=>l.trim()).filter(Boolean)})
}

export async function runCapacity({record,start,sql}) {
  record({k6:execFileSync('k6',['version'],{encoding:'utf8'}).trim(),freeMiB:free()})
  sql('CREATE EXTENSION pg_stat_statements')
  regression(record)
  for(const uid of ['ofa-lab','ofa-queue']) {
    const {dashboard}=await json(3030,'/api/dashboards/uid/'+uid)
    record({uid,panels:dashboard.panels.length,up:await query('up')})
  }
  let apps=1, serial=0, total=0
  const stages=[]
  async function stage(mode,rate,seconds) {
    const run='s'+(++serial)
    if(mode==='routes') sql("INSERT INTO creations(user_id,prompt,content,type) SELECT 'loadtest_"+run+"_'||i,'Topic',repeat('x',4000),'article' FROM generate_series(0,"+rate*seconds+") i")
    let freeMin=free()
    if(freeMin<1300) throw Error('Low host memory')
    const t=Date.now()
    const child=spawn('k6',[...k6,'-e','MODE='+mode,'-e','RATE='+rate,'-e','SECONDS='+seconds,'-e','RUN='+run,'loadtest/stage.js'],
      {stdio:['ignore','pipe','inherit']})
    let raw=''
    child.stdout.on('data',b=>raw+=b)
    const guard=setInterval(()=>{
      freeMin=Math.min(freeMin,free())
      if(freeMin<920 || Date.now()-t>(seconds+40)*1000) child.kill()
    },500)
    // Measure the generator separately from server-side Prometheus samples.
    const generator={}
    if(process.platform==='win32' && child.pid) {
      const watcher=spawn('powershell.exe',['-NoProfile','-Command',`
        $p = Get-Process -Id ${child.pid} -ErrorAction Stop
        while (!$p.HasExited) {
          $p.Refresh()
          Write-Output "$($p.TotalProcessorTime.TotalMilliseconds) $($p.PeakWorkingSet64)"
          Start-Sleep -Milliseconds 500
        }`],{windowsHide:true,stdio:['ignore','pipe','ignore']})
      watcher.stdout.on('data',buf=>{
        const [cpu,mem]=buf.toString().trim().split(/\r?\n/).at(-1).split(' ').map(Number)
        if(cpu && mem) Object.assign(generator,{cores:round(cpu/(Date.now()-t)),peakMiB:round(mem/1048576)})
      })
    }
    const [code]=await once(child,'close')
    clearInterval(guard)
    if(!raw) {record({mode,rate,code,freeMin});throw Error('k6 stopped')}
    const data=JSON.parse(raw)
    const monitor=await samples(Math.max(4,Math.ceil(data.elapsedMs/1000)+1),apps)
    const row={mode,apps,run,code,freeMin,start:new Date(t),...data,monitor,generator}
    total+=row.writes
    stages.push(row)
    const reasons=[]
    if(code || row.errors || row.requests!==row.success) reasons.push('errors or threshold')
    if(row.dropped/(row.requests+row.dropped)>.005) reasons.push('drops')
    if(row.byRoute.list?.[1]>150 || row.byRoute.article?.[1]>1300 || row.byRoute.image?.[1]>3100) reasons.push('latency')
    if(monitor.some(m=>m.cores>.92 || m.loopP99PeakMs>80 || m.poolWaiting>10 || m.rssPeak>850)) reasons.push('server')
    if(freeMin<1350) reasons.push('memory')
    record({...row,reasons})
    return !reasons.length
  }
  for(const seconds of [3,12,12,12]) if(!await stage('routes',2,seconds)) throw Error('Route checks failed')
  for(apps of [1,2]) {
    if(apps===2) {await start(2,true,8,true);await sleep(6500)}
    let safe=0
    for(const rate of [10,50,100,250,500,750,1000,1500]) {
      if(!await stage('step',rate,rate<100?5:10)) break
      safe=rate
    }
    if(!safe || !await stage('recovery',10,6)) break
    const hold=Math.min(safe,apps===1?250:500)
    let stable=true
    for(let i=0;i<3;i++) if(!await stage('hold',hold,20)) { stable=false;break }
    if(stable && apps===2) await stage('sustained',hold,60)
    const {dashboard}=await json(3030,'/api/dashboards/uid/ofa-lab')
    for(const id of [3,4,22]) {
      const panel=dashboard.panels.find(p=>p.id===id)
      record({apps,panel:panel.title,series:await query(panel.targets[0].expr)})
    }
    if(free()<1500) break
  }
  // A stopped generator can miss responses to writes already accepted by the API.
  // Allow them to settle, then reconcile each stage and every charged identity.
  for(let i=0;i<15 && Number(sql("SELECT count(*) FROM operations WHERE state='pending'"));i++) await sleep(1000)
  const byRun=JSON.parse(sql(`SELECT json_object_agg(run,n) FROM (
    SELECT split_part(user_id,'_',2) run,count(*) n FROM operations
    WHERE state='completed' GROUP BY 1) groups`))
  let unobserved=0
  for(const {code,run,writes} of stages) {
    const difference=(byRun[run]||0)-writes
    if(!difference) continue
    record({run,code,writes,committed:byRun[run],difference})
    if(code===99 && difference>0) unobserved+=difference
  }
  const accounting=JSON.parse(sql(`SELECT json_build_object(
    'completed',count(*) FILTER (WHERE o.state='completed'),
    'missing',count(*) FILTER (WHERE c.id IS NULL OR c.user_id<>o.user_id OR c.content=''),
    'other',count(*) FILTER (WHERE o.state<>'completed'),
    'charged',count(*) FILTER (WHERE o.charged),
    'usage',(SELECT sum(free_usage) FROM user_usage),
    'mismatches',(SELECT count(*) FROM user_usage u FULL JOIN
      (SELECT user_id,count(*) n FROM operations WHERE charged AND state='completed' GROUP BY user_id) a USING(user_id)
      WHERE coalesce(a.n,0)<>coalesce(u.free_usage,0) OR u.free_usage NOT BETWEEN 0 AND 10))
    FROM operations o LEFT JOIN creations c ON c.operation_id=o.id`))
  const expected=15+total
  record({expected,unobserved,accounting,byRun})
  record({db:sql(`SELECT left(regexp_replace(query,'[[:space:]]+',' ','g'),90),calls,round(mean_exec_time::numeric,4),round(max_exec_time::numeric,4)
    FROM pg_stat_statements WHERE calls>30 ORDER BY total_exec_time DESC LIMIT 15`).split('\n')})
  if(accounting.completed!==expected+unobserved || accounting.missing || accounting.other || accounting.mismatches || accounting.usage!==accounting.charged)
    throw Error('Accounting mismatch')
}
