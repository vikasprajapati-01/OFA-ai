import { Link } from 'react-router-dom'
import { LuMoon, LuSun, LuMenu, LuX, LuArrowUpRight } from 'react-icons/lu'
import { useUser, UserButton } from '@clerk/react'
import { useTheme } from '../context/theme'

export default function Navbar({menu, toggle}) {
  const {user, isLoaded} = useUser()
  const {theme, toggleTheme} = useTheme()
  return <header className="top">
    <nav className={toggle ? 'row bar' : 'row wrap bar'} aria-label="Main">
      {toggle && <button className="mobile icon" aria-label="Toggle navigation" aria-expanded={menu} onClick={toggle}>
        {menu ? <LuX/> : <LuMenu/>}
      </button>}
      <Link className="brand row" to="/"><img width="34" height="34" src="/favicon.svg" alt=""/>OFA</Link>
      <div className="row anchors">{!toggle && <a href="/#tools">Tools</a>}<Link to="/plans">Plans</Link></div>
      <div className="row end">
        <button className="icon" onClick={toggleTheme} aria-label={theme==='dark' ? 'Use light theme' : 'Use dark theme'}>
          {theme === 'dark' ? <LuSun/> : <LuMoon/>}
        </button>
        {!toggle && <Link className="button compact" to="/ai">{user ? 'Workspace' : 'Sign in'} <LuArrowUpRight/></Link>}
        {isLoaded && user && <UserButton/>}
      </div>
    </nav>
  </header>
}
