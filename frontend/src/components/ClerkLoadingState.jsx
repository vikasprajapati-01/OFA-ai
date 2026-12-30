import { useClerk } from '@clerk/react'
import { useEffect, useState } from 'react'

export default function ClerkLoadingState({plans=false}) {
  const {status} = useClerk()
  const [slow, setSlow] = useState(false)
  useEffect(()=>{
    const timer = setTimeout(()=>setSlow(true), 15000)
    return ()=>clearTimeout(timer)
  }, [])

  if (slow || status === 'error') return <p role="alert">
    {plans ? 'Pricing is unavailable.' : 'We couldn’t load sign-in.'}{' '}
    <button onClick={()=>location.reload()}>{plans ? 'Reload plans' : 'Retry'}</button>
  </p>
  return <p role="status">{plans ? 'Loading plans…' : 'Loading sign-in…'}</p>
}
