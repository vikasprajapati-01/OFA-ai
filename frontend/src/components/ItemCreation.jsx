import { useState } from 'react'
import { LuChevronDown, LuChevronUp } from 'react-icons/lu'
import { useApi, message } from '../api'

export default function ItemCreation({item,reload}) {
  const [open,setOpen] = useState(false)
  const [content,setContent] = useState(item.content)
  const [Result,setResult] = useState(null)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [title,setTitle] = useState(item.title || '')
  const [edit,setEdit] = useState(false)
  const api = useApi()
  async function request(method) {
    if (busy) return
    const warning = item.type === 'image' ? ' The image may still be accessible by URL.' : ''
    if (method==='DELETE' && !confirm('Delete this result from history? Used generations will stay the same.' + warning)) return
    setBusy(true)
    setError('')
    try {
      if (method==='GET') {
        // Fetch the renderer and the saved text together on first expansion.
        const [renderer, data] = await Promise.all([
          import('./Result'),
          content ? null : api('user/get-creation/'+item.id)
        ])
        if (data) setContent(data.content)
        setResult(()=>renderer.default)
      } else {
        await api('user/creations/'+item.id,{method,data:method==='PATCH' ? {title} : undefined})
        reload()
      }
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  return <article>
    <button className="row entry" aria-expanded={open} onClick={()=>{
      setOpen(!open)
      if(!open && !Result) request('GET')
    }}>
      <span className="tag">{item.type}</span><strong>{item.title || item.prompt}</strong>
      <small className="end">{new Date(item.created_at).toLocaleDateString()}</small>
      {open ? <LuChevronUp/> : <LuChevronDown/>}
    </button>
    {open && <div className="detail">
      {busy ? <div className="skeleton"/> : Result && content && <Result image={item.type==='image'} content={content}/>}
      {error && <p role="alert">{error} {!Result && <button onClick={()=>request('GET')}>Retry</button>}</p>}
      <div className="row">
        {edit && <><input aria-label="Creation title" value={title} maxLength="120" onChange={e=>setTitle(e.target.value)}/>
          <button disabled={busy || !title.trim()} onClick={()=>request('PATCH')}>Save</button></>}
        <button disabled={busy} onClick={()=>{setTitle(item.title || '');setEdit(!edit)}}>{edit ? 'Cancel' : 'Rename'}</button>
        {!edit && <button className="end danger" disabled={busy} onClick={()=>request('DELETE')}>Delete</button>}
      </div>
    </div>}
  </article>
}
