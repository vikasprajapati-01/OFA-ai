import http from 'k6/http'
import { Counter, Trend } from 'k6/metrics'
import { check } from 'k6'
import execution from 'k6/execution'
import encoding from 'k6/encoding'
import { samplePDF } from './local.js'

const base = 'http://127.0.0.1:8080'
const rate = Number(__ENV.RATE), seconds = Number(__ENV.SECONDS), mode = __ENV.MODE
if (!(rate>0 && rate<=1500 && seconds>0 && seconds<=90)) throw Error('Outside local test limits')
const vus = Math.min(800, Math.ceil(rate*0.69)+15)
const trends = Object.fromEntries(['list','article','title','image','bg','object','resume','cold','warm','detail','usage','rename','delete','live','ready']
  .map(name=>[name,new Trend('ms_'+name,true)]))
const success = new Counter('successes')
const writes = new Counter('writes')
const png = encoding.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
export const options = {
  maxRedirects:0, summaryTrendStats:['med','p(95)','p(99)','p(90)','max','count'],
  scenarios:{stage:{executor:'constant-arrival-rate',rate,timeUnit:'1s',duration:seconds+'s',
    preAllocatedVUs:mode==='routes'?20:vus,gracefulStop:'12s'}},
  thresholds:{checks:[{threshold:'rate>0.99',abortOnFail:true,delayAbortEval:'3s'}],
    dropped_iterations:[{threshold:'count<'+Math.max(2,Math.ceil(rate*seconds*.02)),abortOnFail:true}]},
  systemTags:['status','method','name','scenario','expected_response']
}
function call(name,path,user,premium,body,method=body?'POST':'GET') {
  const form = body && (body.image || body.resume)
  const headers = {'x-load-test-user':user,'x-load-test-plan':premium?'premium':'free',
    'x-load-test-secret':'lab-secret', ...(!form && {'Content-Type':'application/json'})}
  const r = http.request(method,base+path,form?body:body?JSON.stringify(body):null,
    {headers,timeout:'8s',tags:{name,endpoint:name}})
  trends[name].add(r.timings.duration)
  let data
  try { data = name==='live'?{success:r.body==='Server Live'}:r.json() } catch { data={} }
  const ok = check(r,{valid:()=>r.status===200 && (name==='ready'?data.ok:data.success) &&
    (method!=='POST'||!!data.data) && (name!=='detail'||!!data.content) &&
    (name!=='usage'||data.used===0 && data.limit===10) &&
    (!['cold','warm'].includes(name)||data.total===1)})
  success.add(ok?1:0)
  if(method==='POST' && ok) writes.add(1)
  if(!ok) throw Error(name+' '+r.status)
  return data
}
export default function () {
  const i=execution.scenario.iterationInTest
  const prefix='loadtest_'+__ENV.RUN+'_'
  if(mode==='routes') {
    const user=prefix+i
    const get=(name,path)=>call(name,path,user,false)
    get('live','/')
    get('ready','/ready')
    get('usage','/api/user/usage')
    const path='/api/user/get-user-creations'
    const id=get('cold',path).creations[0].id
    get('warm',path)
    get('detail','/api/user/get-creation/'+id)
    call('rename','/api/user/creations/'+id,user,false,{title:'Edited'},'PATCH')
    call('delete','/api/user/creations/'+id,user,false,null,'DELETE')
    const action=['article','title','image','bg','object','resume'][i%6]
    return generate(action,user,true,i)
  }
  // Permute a 100-operation cycle so even short runs include long calls.
  const n=i*37%100
  const action=n<58?'list':n<78?'article':n<88?'title':n<98?'image':'bg'
  const premium=action==='bg' || __VU%10<3
  const user=prefix+(premium?'p'+__VU:'f'+__VU+'_'+Math.floor(__ITER/8))
  if(action==='list') call(action,'/api/user/get-user-creations',user,premium)
  else generate(action,user,premium,i)
}
function generate(action,user,premium,i) {
  const route={article:'generate-article',title:'generate-blog-title',image:'generate-image',bg:'remove-image-bg',object:'remove-image-object',resume:'review-resume'}[action]
  let data={prompt:'Synthetic topic '+i}
  if(action==='resume') data={resume:http.file(samplePDF(),'sample.pdf','application/pdf')}
  if(action==='bg'||action==='object') data={image:http.file(png,'sample.png','image/png'),object:'chair'}
  call(action,'/api/ai/'+route,user,premium,data)
}
export function handleSummary({metrics,state}) {
  const val=k=>metrics[k]?.values || {}
  const dist=k=>['med','p(95)','p(99)','p(90)','max','count'].map(s=>val(k)[s])
  const byRoute=Object.fromEntries(Object.keys(trends).filter(k=>val('ms_'+k).count).map(k=>[k,dist('ms_'+k)]))
  return {stdout:JSON.stringify({rate,seconds,elapsedMs:state.testRunDurationMs,requests:val('http_reqs').count,
    httpRps:val('http_reqs').rate,success:val('successes').count,successRate:val('successes').rate,
    errors:val('checks').fails,dropped:val('dropped_iterations').count||0,writes:val('writes').count||0,
    peakVUs:val('vus').max,allocated:val('vus_max').max,all:dist('http_req_duration'),byRoute},
    (_,v)=>typeof v==='number'?+v.toFixed(3):v)}
}
