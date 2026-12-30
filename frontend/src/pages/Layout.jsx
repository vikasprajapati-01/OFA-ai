import { useCallback, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useUser, SignIn, ClerkFailed } from '@clerk/react'
import Sidebar from '../components/Sidebar'
import Navbar from '../components/Navbar'
import { useApi } from '../api'

function Workspace() {
  const [menu, setMenu] = useState(false)
  const [usage, setUsage] = useState()
  const api = useApi()
  const version = useRef(0)
  const reload = useCallback(async (fresh=false) => {
    const current = ++version.current
    const data = await api('user/usage',{fresh:!!fresh}).catch(()=>null)
    if (current === version.current) setUsage(data)
  }, [api])
  useEffect(()=>{
    let last = Date.now()
    const refresh = () => {
      if (Date.now()-last < 3000) return
      last = Date.now()
      reload(true)
    }
    const timer = setTimeout(()=>reload(true), 0)
    window.addEventListener('focus', refresh)
    return () => { clearTimeout(timer); window.removeEventListener('focus', refresh) }
  }, [reload])
  return <div onKeyDown={e=>{if(e.key==='Escape') setMenu(false)}}>
    <Navbar menu={menu} toggle={()=>setMenu(!menu)}/>
    <div className="workspace">
      <Sidebar {...{menu, usage, reload}} close={()=>setMenu(false)}/>
      <main className="work"><Outlet context={{usage,reload}}/></main>
    </div>
  </div>
}

export default function Layout() {
  const {user, isLoaded} = useUser()
  const {pathname} = useLocation()
  if (!isLoaded) return <main className="wrap">
    <ClerkFailed><p role="alert">Account access unavailable. <button onClick={()=>location.reload()}>Retry</button></p></ClerkFailed>
    <div aria-label="Loading workspace" className="skeleton loading"/></main>
  if (!user) return <><Navbar/><main className="signin">
    <h1>Sign in to your workspace</h1><SignIn routing="hash" forceRedirectUrl={pathname} signUpForceRedirectUrl={pathname}/>
  </main></>
  return <Workspace key={user.id}/>
}
