import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import process from 'node:process'

export default defineConfig(({mode,command})=>{
  if (command === 'build' && process.env.NODE_ENV === 'development')
    throw Error('Development mode is only supported by the dev server')
  if (command === 'build' && (process.env.VERCEL || process.env.VERCEL_ENV)) {
    const env = loadEnv(mode,process.cwd(),'VITE_')
    const key = env.VITE_CLERK_PUBLISHABLE_KEY
    if (!/^pk_(test|live)_.+/.test(key || '') || (process.env.VERCEL_ENV==='production' && !key.startsWith('pk_live_')))
      throw Error('Set the Clerk publishable key for this environment')
    if (!/^https:\/\/[\w.-]+(:\d+)?\/?$/.test(env.VITE_BASE_URL))
      throw Error('Set VITE_BASE_URL to the HTTPS API origin')
  }
  return {plugins:[react(),tailwindcss()],server:{strictPort:true}}
})
