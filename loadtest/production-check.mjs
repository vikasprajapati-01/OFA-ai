import { spawn } from 'node:child_process'
import { once } from 'node:events'

// Supply only dummy credentials. Never load a local .env or make provider requests.
const { SystemRoot, PATH, Path } = process.env
process.env = {
  SystemRoot, PATH: PATH || Path, CLERK_TELEMETRY_DISABLED:'1', NODE_ENV:'production', LOAD_TEST:'false',
  FRONTEND_ORIGIN:'https://example.invalid',
  CLERK_PUBLISHABLE_KEY:'pk_live_ZXhhbXBsZS5jbGVyay5hY2NvdW50cy5kZXYk', CLERK_SECRET_KEY:'sk_live_dummy',
  GEMINI_API_KEY:'dummy', CLIPDROP_API_KEY:'dummy', CLOUDINARY_CLOUD_NAME:'dummy',
  CLOUDINARY_API_KEY:'dummy', CLOUDINARY_API_SECRET:'dummy', DATABASE_URL:'postgresql://dummy:dummy@localhost.invalid/db'
}
globalThis.fetch = () => { throw Error('External fetch disabled') }
const { default: app } = await import('../backend/app.js')
const server = app.listen(0,'127.0.0.1')
await once(server,'listening')
try {
  const url = 'http://127.0.0.1:' + server.address().port
  const child = spawn('k6',['run','--quiet','--no-usage-report','-e','BASE_URL='+url,'loadtest/prod-mode.js'],{stdio:'inherit'})
  const [status] = await once(child,'exit')
  process.exitCode = status ?? 1
} finally {
  server.close()
}
