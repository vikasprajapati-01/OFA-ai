import axios from 'axios'
import { useAuth } from '@clerk/react'
import { useCallback, useLayoutEffect, useRef } from 'react'

const baseURL = import.meta.env.VITE_BASE_URL || (import.meta.env.DEV ? 'http://localhost:3000' : '')
const client = axios.create({ baseURL, timeout: 15000 })
export const queueEnabled = import.meta.env.DEV && import.meta.env.VITE_QUEUE_ENABLED === 'true' &&
  /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(baseURL)

export function useApi() {
  const {getToken} = useAuth()
  const tokenGetter = useRef(getToken)
  useLayoutEffect(()=>{ tokenGetter.current = getToken },[getToken])
  return useCallback(async (url, {fresh=false,...options}={}) => {
    let timer
    let token
    try {
      token = await Promise.race([
        tokenGetter.current({skipCache:fresh}),
        new Promise(resolve=>{ timer=setTimeout(()=>resolve(null),10000) })
      ])
    } finally { clearTimeout(timer) }
    if (!token) throw Error('Sign in required.')
    const {data} = await client({url: '/api/'+url, ...options,
      timeout:options.method==='POST' ? 160000 : 15000,
      headers: {...options.headers, Authorization: 'Bearer '+token}})
    if (data?.success !== true) throw Error('Invalid API response')
    return data
  }, [])
}

export function message(error) {
  if (error.response?.status===401 || error.message==='Sign in required.')
    return 'Your session has expired. Refresh this page to sign in again.'
  if (error.response?.status===413) return 'This file is too large. Choose a smaller file.'
  const seconds = error.response?.headers?.['retry-after']
  const text = error.response?.data?.message || 'Could not reach the workspace. Check your connection and try again.'
  return seconds ? `${text} Retry in ${seconds} seconds.` : text
}
