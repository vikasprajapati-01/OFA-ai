import assert from 'node:assert/strict';
import { randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import pg from 'pg';
import { neonConfig } from '@neondatabase/serverless';
import axios from 'axios';
import { v2 as cloudinary } from 'cloudinary';
import { samplePDF } from './pdf.js';

const connectionString = process.env.TEST_DATABASE;
if (!/^postgres(?:ql)?:\/\/[\w-]+:[\w-]+@(?:127\.0\.0\.1|localhost|postgres):\d{1,5}\/loadtest$/.test(connectionString))
    throw Error('Requires an isolated test database');
const { privateKey, publicKey } = generateKeyPairSync('rsa',{modulusLength:2048});
const origin = 'https://example.invalid';
process.env = {
    NODE_ENV:'production', FRONTEND_ORIGIN:origin, CLERK_TELEMETRY_DISABLED:'1',
    CLERK_PUBLISHABLE_KEY:'pk_live_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk', CLERK_SECRET_KEY:'sk_live_dummy',
    CLERK_JWT_KEY:publicKey.export({type:'spki',format:'pem'}),
    DATABASE_URL:'postgresql://dummy:dummy@example.invalid/db',
    GEMINI_API_KEY:'dummy', CLIPDROP_API_KEY:'dummy', CLOUDINARY_CLOUD_NAME:'dummy',
    CLOUDINARY_API_KEY:'dummy', CLOUDINARY_API_SECRET:'dummy'
};
const user = 'user_' + randomUUID().replaceAll('-','');
const now = Math.floor(Date.now()/1000);
function session(pla, overrides={}) {
    const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const body = encode({alg:'RS256',typ:'JWT',kid:'local'}) + '.' + encode({
        iss:'https://example.clerk.accounts.dev', sub:user, sid:'sess_local', azp:origin,
        iat:now, nbf:now-5, exp:now+120, v:2, pla, ...overrides
    });
    return body + '.' + sign('RSA-SHA256',Buffer.from(body),privateKey).toString('base64url');
}

// Exercise the installed Neon HTTP driver's serialization against real local PostgreSQL.
const db = new pg.Client({ connectionString, types:{ getTypeParser:()=>value=>value } });
await db.connect();
neonConfig.fetchFunction = async (_, {body}) => {
    const {query,params} = JSON.parse(body);
    const {rows,fields} = await db.query({text:query,values:params,rowMode:'array'});
    return Response.json({rows,fields});
};
const local = fetch;
let generations = 0, profiles = 0, fail = false;
globalThis.fetch = async (url,options) => {
    if (String(url) === 'https://api.clerk.com/v1/users/' + user) {
        profiles++;
        return Response.json({object:'user',id:user,public_metadata:{free_usage:3}});
    }
    assert.equal(String(url),'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.ok(JSON.parse(options.body).messages[0].content);
    generations++;
    if (fail) return Response.json({error:{message:'private content'}},{status:429});
    return Response.json({choices:[{message:{content:'Saved text'}}]});
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==','base64');
const image = 'https://res.cloudinary.com/example/image/upload/result.png';
axios.post = async (url,form) => {
    assert.equal(url,'https://clipdrop-api.co/text-to-image/v1');
    assert.ok(form.get('prompt'));
    return {headers:{'content-type':'image/png'},data:fail ? Buffer.from('bad') : png};
};
cloudinary.uploader.upload_stream = (_,done) => new Writable({
    write(chunk,encoding,cb) { assert.deepEqual(chunk,png); cb(); done(null,{secure_url:image}); }
});
cloudinary.uploader.upload = async (_,options) => {
    assert.equal(options.eager[0].format,'png');
    assert.ok(['gen_remove:prompt_bird','background_removal'].includes(options.eager[0].effect));
    return {eager:[fail ? {error:'unavailable'} : {secure_url:image}]};
};
const { default:app } = await import('../app.js');
const server = app.listen(0,'127.0.0.1');
await once(server,'listening');
const free = session('u:free_user'), premium = session('u:premium');
async function call(path,token=free,data,key=randomUUID(),method=data?'POST':'GET') {
    const form = data instanceof FormData;
    const res = await local('http://127.0.0.1:'+server.address().port+'/api/'+path,{
        headers:{Authorization:'Bearer '+token,'Idempotency-Key':key,Origin:origin,
            ...(!form && {'Content-Type':'application/json'})},
        method,body:form ? data : JSON.stringify(data)
    });
    assert.equal(res.headers.get('access-control-allow-origin'),origin);
    return {status:res.status,...await res.json()};
}
try {
    for(const token of [session('u:premium',{exp:now-100}),session('u:premium',{azp:'https://wrong.invalid'})])
        assert.equal((await call('user/usage',token)).status,401);
    assert.equal((await call('user/usage')).used,3);
    assert.equal((await call('user/usage',premium)).plan,'premium');
    assert.equal((await call('user/usage',session('o:premium'))).plan,'free');
    const text = {prompt:'Synthetic topic',plan:'premium'};
    for(const route of ['generate-article','generate-blog-title','generate-image']) {
        const path = 'ai/'+route;
        const first = await call(path,free,text,route);
        assert.equal(first.status,200);
        assert.equal((await call(path,free,text,route)).operationId,first.operationId);
    }
    assert.equal(generations,2);
    for (const [body,status] of [[samplePDF(),200],[samplePDF(true),400],['%PDF-corrupt',400]]) {
        const resume = new FormData();
        resume.append('resume',new Blob([body],{type:'application/pdf'}),'test.pdf');
        assert.equal((await call('ai/review-resume',free,resume)).status,403);
        assert.equal((await call('ai/review-resume',premium,resume)).status,status);
    }
    assert.equal(generations,3);
    assert.equal((await call('ai/generate-image',free,{prompt:'x'.repeat(1001)})).status,400);
    const form = new FormData();
    form.append('image',new Blob([png],{type:'image/png'}),'photo.png');
    form.append('object','bird');
    for(const path of ['ai/remove-image-object','ai/remove-image-bg']) {
        assert.equal((await call(path,free,form)).status,403);
        assert.equal((await call(path,premium,form)).data,image);
    }
    for (const extra of [0, 1]) {
        const upload = new FormData();
        const bytes = Buffer.alloc(4 * 1024 * 1024 + extra);
        png.copy(bytes);
        upload.append('image', new Blob([bytes], { type:'image/png' }), 'limit.png');
        assert.equal((await call('ai/remove-image-bg', premium, upload)).status, extra ? 413 : 200);
    }
    fail = true;
    const result = await call('ai/generate-article',free,text);
    assert.equal(result.status,429);
    assert.ok(!JSON.stringify(result).includes('private content'));
    assert.equal(generations,4);
    assert.equal((await call('ai/generate-image',free,text)).status,502);
    assert.equal((await call('ai/remove-image-bg',premium,form)).status,502);
    assert.equal((await call('user/usage')).used,6);
    assert.equal(profiles,1);
    const history = await call('user/get-user-creations');
    assert.equal(history.total,7);
    assert.ok(!JSON.stringify(history).includes('example experience'));
    const id = history.creations[0].id;
    assert.equal((await call('user/get-creation/'+id)).content,image);
    assert.equal((await call('user/creations/'+id,free,{title:'Title'},'rename','PATCH')).status,200);
    assert.equal((await call('user/creations/'+id,free,undefined,'delete','DELETE')).status,200);
} finally {
    server.close();
    await db.end();
}
