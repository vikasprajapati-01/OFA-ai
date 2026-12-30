import { clerkFrontendApiProxy } from '@clerk/backend/proxy';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export async function proxyClerk(req, res) {
    // The Vercel rewrite targets the API, but Clerk validates the public UI origin.
    const frontend = new URL(process.env.FRONTEND_ORIGIN);
    const headers = new Headers(req.headers);
    for (const name of Object.keys(req.headers)) {
        if (name.startsWith('x-vercel-')) headers.delete(name);
    }
    headers.set('x-forwarded-host', frontend.host);
    headers.set('x-forwarded-proto', 'https');
    headers.delete('cf-connecting-ip');
    headers.delete('x-real-ip');
    headers.set('x-forwarded-for', req.ip);
    const request = new Request(frontend.origin + req.originalUrl, {
        method:req.method, headers,
        ...(!['GET','HEAD'].includes(req.method) && {body:Readable.toWeb(req), duplex:'half'})
    });
    const response = await clerkFrontendApiProxy(request);
    res.status(response.status);
    // Clerk can set several session cookies. Preserve each as a separate header.
    for (const [key, value] of response.headers) {
        if (key !== 'set-cookie') res.setHeader(key, value);
    }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    if (!response.body) return res.end();
    await pipeline(Readable.fromWeb(response.body), res);
}
