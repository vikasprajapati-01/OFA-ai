import { Link, NavLink } from 'react-router-dom'
import { LuLayoutGrid, LuLockKeyhole } from 'react-icons/lu'
import { AiToolsData } from '../assets/data'

export default function Sidebar({menu, close, usage, reload}) {
  return <aside className={menu ? 'open' : ''}>
    <nav aria-label="Workspace">
      <NavLink to="/ai" end onClick={close}><LuLayoutGrid/> Overview</NavLink>
      <div className="eyebrow">TOOLS</div>
      {AiToolsData.map(({slug,title,Icon,upload})=>
        <NavLink key={slug} to={'/ai/'+slug} onClick={close}>
          <Icon/>{title}{upload && usage?.plan==='free' && <LuLockKeyhole className="end lock" aria-label="Premium"/>}
        </NavLink>)}
    </nav>
    <div className="card allowance">
      {usage === undefined ? <div className="skeleton"/> : usage === null ?
        <button onClick={()=>reload(true)}>Retry usage check</button> : usage.plan==='premium' ? 'Premium plan' :
        <><strong>Free plan</strong><progress value={usage.used} max={usage.limit} aria-label="Generations used"/>
          <small>{Math.max(0,usage.limit-usage.used)} of {usage.limit} generations left</small></>}
      <Link to="/plans">View plans</Link>
    </div>
  </aside>
}
