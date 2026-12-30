import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useUser, SignIn, SignUp } from '@clerk/react'
import { AiToolsData } from '../assets/data'
import ClerkLoadingState from '../components/ClerkLoadingState'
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

export default function Layout({authPage}) {
  const {user, isLoaded} = useUser()
  const {pathname, search} = useLocation()
  const signup = authPage === 'sign-up'
  const requestedTool = new URLSearchParams(search).get('tool')
  const tool = AiToolsData.find(({slug})=>signup ? requestedTool === slug : pathname === '/ai/' + slug)
  const destination = tool ? '/ai/' + tool.slug : '/ai'
  if (!isLoaded || !user) return <><Navbar/><main className="signin">
    {!isLoaded && <h1>{signup ? 'Create your account' : 'Sign in to your workspace'}</h1>}
    {!isLoaded ? <ClerkLoadingState/> : signup
      ? <SignUp routing="hash" signInUrl={tool ? destination : '/login'}
          forceRedirectUrl={destination}/>
      : <SignIn routing="hash" withSignUp={false} transferable={false}
          signUpUrl={tool ? '/sign-up?tool=' + tool.slug : '/sign-up'} forceRedirectUrl={destination}/>}
  </main></>
  if (authPage) return <Navigate to={destination} replace/>
  return <Workspace key={user.id}/>
}
