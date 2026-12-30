import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

test('production Clerk proxy uses the configured UI origin and streams sign-in requests', async t => {
    const origin = 'https://example.invalid';
    const localFetch = globalThis.fetch;
    const originalEnv = process.env;
    t.after(()=>{ process.env = originalEnv; });
    process.env = {
        NODE_ENV:'production', VERCEL:'1', VERCEL_ENV:'production', FRONTEND_ORIGIN:origin,
        CLERK_TELEMETRY_DISABLED:'1', CLERK_SECRET_KEY:'sk_live_dummy',
        CLERK_PUBLISHABLE_KEY:'pk_live_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk',
        DATABASE_URL:'postgresql://dummy:dummy@example.invalid/db', GEMINI_API_KEY:'dummy',
        CLIPDROP_API_KEY:'dummy', CLOUDINARY_CLOUD_NAME:'dummy', CLOUDINARY_API_KEY:'dummy',
        CLOUDINARY_API_SECRET:'dummy'
    };
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const { headers, body } = options;
        calls.push({url, headers, body:await new Response(body).text()});
        if (options.method === 'GET') return new Response('script', {headers:{'Content-Type':'text/javascript'}});
        return new Response('ok', {headers:[
            ['Set-Cookie','first=1; Secure; HttpOnly'], ['Set-Cookie','second=2; Secure; HttpOnly']
        ]});
    });
    const { default:app } = await import('../app.js');
    const server = app.listen(0,'127.0.0.1');
    t.after(()=>server.close());
    await once(server,'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const result = await localFetch(base + '/__clerk/v1/client?mode=test', {
        method:'POST', body:'sample=1', headers:{'X-Forwarded-Host':'wrong.invalid','X-Vercel-Oidc-Token':'dummy'}
    });
    assert.equal(await result.text(), 'ok');
    assert.deepEqual(result.headers.getSetCookie(), ['first=1; Secure; HttpOnly','second=2; Secure; HttpOnly']);
    assert.equal(result.headers.has('Clerk-Secret-Key'), false);
    const script = await localFetch(base + '/__clerk/npm/@clerk/clerk-js@6/dist/clerk.browser.js');
    assert.equal(script.headers.get('Content-Type'), 'text/javascript');
    assert.equal(await script.text(), 'script');
    assert.equal((await localFetch(base + '/__clerk-other')).status, 404);
    assert.equal(calls.length, 2);
    assert.equal(new URL(calls[1].url).pathname, '/npm/@clerk/clerk-js@6/dist/clerk.browser.js');
    assert.equal(new URL(calls[0].url).pathname, '/v1/client');
    assert.equal(new URL(calls[0].url).search, '?mode=test');
    assert.equal(calls[0].headers.get('Clerk-Proxy-Url'), origin + '/__clerk');
    assert.equal(calls[0].headers.get('Clerk-Secret-Key'), 'sk_live_dummy');
    assert.equal(calls[0].headers.has('X-Vercel-Oidc-Token'), false);
    assert.equal(calls[0].body, 'sample=1');
});
