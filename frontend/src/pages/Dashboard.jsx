import { useEffect, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useUser } from '@clerk/react'
import AIComp from '../components/AIComp'
import ItemCreation from '../components/ItemCreation'
import { useApi, message } from '../api'

export default function Dashboard() {
  const {user} = useUser()
  const {usage,reload:refreshUsage} = useOutletContext()
  const [offset,setOffset] = useState(0)
  const [page,setPage] = useState()
  const [version,refresh] = useState(0)
  const api = useApi()
  const reload = () => { setPage(null); refresh(v=>v+1) }
  useEffect(()=>{
    const controller = new AbortController()
    const timer = setTimeout(()=>api('user/get-user-creations?offset='+offset,{signal:controller.signal})
      .then(data=>{
        if (controller.signal.aborted) return
        if (offset && !data.creations.length) setOffset(Math.max(0,offset-50))
        else setPage(data)
      })
      .catch(err=>{if(!controller.signal.aborted) setPage({error:message(err)})}),0)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[api,offset,version])
  return <>
    <div className="eyebrow">WORKSPACE{user.firstName && ' / '+user.firstName}</div><h1>What will you create?</h1>
    <div className="card summary row">
      {usage === undefined ? <div className="skeleton"/> : !usage ?
        <button onClick={()=>refreshUsage(true)}>Usage unavailable · Retry</button> :
        <><strong>{usage.plan==='premium' ? 'Premium' : 'Free'} plan</strong>
          {usage.plan==='free' && <span>{Math.max(0,usage.limit-usage.used)} of {usage.limit} generations remaining</span>}
          {page?.total !== undefined && <span>{page.total} saved</span>}</>}
      <Link className="end" to="/plans">{usage?.plan==='premium' ? 'Manage plan' : 'View plans'}</Link>
    </div>
    <AIComp compact/>
    <div className="row historyTitle"><h2>Creation history</h2><small>{page?.total}</small>
      <button className="end" disabled={!page} onClick={reload}>Refresh</button>
    </div>
    {!page ? [1,2,3].map(i=><div key={i} className="skeleton item"/>) :
      page.error ? <p role="alert">{page.error} <button onClick={reload}>Retry</button></p> :
        !page.total ? <div className="card empty"><strong>Nothing saved yet</strong><small>Choose a tool above to make your first creation.</small></div> :
          <div className="card list">{page.creations.map(item=><ItemCreation key={item.id} item={item} reload={reload}/>)}</div>}
    {page?.total>50 && <div className="row pagination">
      <button disabled={!offset} onClick={()=>{setOffset(offset-50);setPage(null)}}>Previous</button>
      <small>{offset+1}–{offset+page.creations.length} of {page.total}</small>
      <button disabled={offset+50>=page.total} onClick={()=>{setOffset(offset+50);setPage(null)}}>Next</button>
    </div>}
  </>
}
