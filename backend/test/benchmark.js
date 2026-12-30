import '../config/labOnly.js';
// Run inside the isolated Compose network. No configurable HTTP destination.
import { lab } from '../config/runtime.js';
import { pool } from '../config/db.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { resolve4 } from 'node:dns/promises';
import { history } from '../controller/userController.js';
import { redis } from '../config/cache.js';

if (!lab || !pool) throw Error('Isolated benchmark only');
const mode = process.argv[2];
const owner = 'loadtest_bench';
const api = 'http://nginx/api/';
const headers = { 'Content-Type': 'application/json', 'x-load-test-secret': process.env.LOAD_TEST_SECRET,
    'x-load-test-user': owner, 'x-load-test-plan': 'premium' };
const percentiles = values => {
    values.sort((a,b) => a-b);
    return [0.5,0.95,0.99,0.9,1].map(q => +values[Math.ceil(q*values.length)-1]?.toFixed(2));
};

async function seed() {
    await pool.query(`INSERT INTO creations(user_id,prompt,content,type,created_at)
        SELECT $1,'Topic ' || n,repeat('x',4000),'article',now()-n*interval '1 second'
        FROM generate_series(1,1000) n WHERE NOT EXISTS (SELECT FROM creations WHERE user_id=$1)`, [owner]);
    await pool.query('ANALYZE creations');
}

async function queries() {
    const list = "SELECT id,prompt,type,created_at,CASE WHEN type='image' THEN content END AS content FROM creations WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50";
    const count = 'SELECT count(*)::int FROM creations WHERE user_id=$1';
    const old = () => Promise.all([list,count].map(q => pool.query(q,[owner])));
    const current = () => history(owner,50,0);
    let actual;
    const query = pool.query.bind(pool);
    pool.query = (text, params) => { actual = [text,params]; return query(text,params); };
    await current();
    pool.query = query;
    for (const [sql, args] of [[list,[owner]],[count,[owner]],actual]) {
        const plan = await pool.query('EXPLAIN (ANALYZE,BUFFERS) ' + sql,args);
        console.log(JSON.stringify({ plan: plan.rows.map(r => r['QUERY PLAN']) }));
    }
    for (let trial = 0; trial <= 3; trial++) {
        const samples = [[],[],[]];
        for (let j = 0; j < 100; j++) {
            const t = performance.now();
            await pool.query('SELECT 1');
            samples[2].push(performance.now()-t);
            for (const index of (j%2 ? [0,1] : [1,0])) {
                const start = performance.now();
                await [old,current][index]();
                samples[index].push(performance.now()-start);
            }
        }
        if (trial) console.log(JSON.stringify({ mode, trial, before:percentiles(samples[0]), after:percentiles(samples[1]), roundTrip:percentiles(samples[2]) }));
    }
}

async function snapshot() {
    const hosts = (await resolve4('app')).map(ip => ip + ':3000');
    const result = { appCount: hosts.length, cpu:0, rss:0, busy:0, max:0, backlog:0, hit:0, miss:0, wait:0, processing:0, completed:0, loop:0, waiting:0 };
    if (!process.env.LEGACY) hosts.push('worker:3001');
    for (const host of hosts) {
        const raw = await (await fetch('http://' + host + '/metrics', {signal:AbortSignal.timeout(4000)})).text();
        const value = prefix => Number(raw.split('\n').find(l => l.startsWith(prefix+' '))?.split(' ')[1] || 0);
        result.cpu += value('process_cpu_seconds_total');
        result.rss += value('process_resident_memory_bytes') / 1048576;
        result.busy += value('db_pool_connections{state="total"}')-value('db_pool_connections{state="idle"}');
        result.max += value('db_pool_connections{state="max"}') || 15;
        result.loop = Math.max(result.loop,1000*value('nodejs_eventloop_lag_p99_seconds'));
        result.waiting += value('db_pool_connections{state="waiting"}');
        result.backlog = Math.max(result.backlog,value('queue_jobs{state="waiting"}'));
        for (const what of ['hit','miss']) result[what] += value(`ofa_events_total{event="cache_${what}"}`);
        for (const phase of ['wait','processing']) result[phase] += value(`ofa_job_seconds_sum{phase="${phase}"}`);
        result.completed += value('ofa_events_total{event="job_completed"}');
    }
    return result;
}

async function run(trial, rate, seconds) {
    const ack = [], done = [], pending = [], samples = [];
    let errors = 0, dropped = 0, active = 0, requests = 0;
    const before = await snapshot();
    const start = performance.now();
    async function request(i) {
        const then = performance.now();
        const read = mode === 'history' || (mode === 'steady' && i%5 !== 0);
        const route = read ? 'user/get-user-creations' : (mode === 'queue' ? 'queue' : 'ai') + '/generate-article';
        const h = read ? headers : { ...headers, 'x-load-test-user': 'loadtest_write_' + (i%5), 'Idempotency-Key': randomUUID() };
        const opts = () => ({ headers:h, redirect:'error', signal:AbortSignal.timeout(10000) });
        requests++;
        const response = await fetch(api + route, { ...opts(), ...(!read && {method:'POST',body:'{"prompt":"Synthetic article"}'}) });
        const data = await response.json();
        if (!data.success || response.status !== (mode==='queue' ? 202 : 200)) throw Error('request');
        if (read && (data.total !== 1000 || data.creations.length !== 50)) throw Error('history');
        if (!read && mode !== 'queue' && !data.data) throw Error('empty');
        ack.push(performance.now()-then);
        if (mode === 'queue') {
            while (true) {
                if (performance.now()-then > 15000) throw Error('timeout');
                await sleep(50);
                requests++;
                const status = await (await fetch(api+'queue/jobs/'+data.jobId,opts())).json();
                if (status.success && status.state === 'completed' && status.data) break;
                if (!status.success || status.state === 'failed') throw Error('job');
            }
        }
        done.push(performance.now()-then);
    }
    for (let i=0; i<rate*seconds; i++) {
        const delay = start + i*1000/rate - performance.now();
        if (delay>0) await sleep(delay);
        if (errors>2) throw Error('Stopping unstable run');
        if (active>=48 || delay < -150) { dropped++; continue; }
        if (i%rate===0) samples.push(snapshot());
        active++;
        pending.push(request(i).catch(() => errors++).finally(() => active--));
    }
    await Promise.all(pending);
    const elapsed = Math.max(seconds,(performance.now()-start)/1000);
    const after = await snapshot();
    const peak = key => Math.max(...points.map(p => p[key]));
    const points = [before,...await Promise.all(samples),after];
    const delta = key => after[key]-before[key];
    const completed = delta('completed');
    const row = { mode,trial,rate,seconds,apps:before.appCount,cache:process.env.CACHE_ENABLED,
        concurrency:process.argv[3],success:done.length,errors,dropped,ack:percentiles(ack),done:percentiles(done),
        successRate:done.length/elapsed,cpuCores:delta('cpu')/elapsed,rssStart:before.rss,rssEnd:after.rss,rssPeak:peak('rss'),
        httpRps:requests/elapsed,requests,drainMs:(elapsed-seconds)*1000,loopP99PeakMs:peak('loop'),poolWaitingPeak:peak('waiting'),
        poolPeak:peak('busy'),poolMax:before.max,backlog:peak('backlog'),hits:delta('hit'),misses:delta('miss'),
        completed,waitMs:completed ? delta('wait')*1000/completed:null,workMs:completed ? delta('processing')*1000/completed:null };
    if (process.env.LEGACY) Object.assign(row,{hits:null,misses:null,completed:null});
    if (trial) console.log(JSON.stringify(row, (_,v)=> typeof v === 'number' ? +v.toFixed(3) : v));
    if (errors || dropped > rate*seconds*0.05) throw Error('Stopping unstable benchmark');
}

try {
    await seed();
    if (mode === 'seed') console.log(JSON.stringify({mode, owner}));
    else if (mode === 'query') await queries();
    else {
        if (!['history','steady','sync','queue'].includes(mode)) throw Error('Unknown workload');
        await run(0,5,2);
        for (let trial=1; trial<=3; trial++) {
            const [rate, seconds] = mode==='history' ? [60,5] : mode==='steady' ? [15,20] : [10,3];
            await run(trial,rate,seconds);
        }
    }
} finally {
    redis?.disconnect();
    await pool.end();
}
