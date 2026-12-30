import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

export async function startLab() {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL || process.env.VERCEL_ENV)
    throw Error('Local development only')
  const server = await createServer({
    envDir:false,
    define:{
      'import.meta.env.VITE_BASE_URL':JSON.stringify('http://127.0.0.1:5190'),
      'import.meta.env.VITE_QUEUE_ENABLED':'"true"'
    },
    resolve:{alias:{'@clerk/react':fileURLToPath(new URL('./clerk.jsx',import.meta.url))}},
    server:{
      host:'127.0.0.1', port:5190, strictPort:true, cors:false,
      proxy:{'/api':{
        target:'http://127.0.0.1:8080',
        headers:{'x-load-test-secret':'lab-secret','x-load-test-user':'loadtest_preview',
          'x-load-test-plan':process.env.LAB_PLAN === 'premium' ? 'premium' : 'free'},
        configure(proxy) {
          proxy.on('proxyReq', request => request.removeHeader('authorization'))
        }
      }}
    }
  })
  await server.listen()
  return server
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startLab()
  server.printUrls()
}
