import { useEffect, useRef, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { LuArrowRight, LuUpload, LuFile, LuLightbulb } from 'react-icons/lu'
import { queueEnabled, useApi, message } from '../api'
import Result from '../components/Result'

const states = {pending:'Accepted', waiting:'Waiting for a worker', active:'Generating', delayed:'Waiting to retry', paused:'Paused'}

function Preview({file}) {
  const image = useRef()
  useEffect(()=>{
    const url = URL.createObjectURL(file)
    image.current.src = url
    return ()=>URL.revokeObjectURL(url)
  },[file])
  return <img ref={image} className="uploadPreview" alt="Selected image"/>
}

export default function ToolPage({tool}) {
  const {usage,reload} = useOutletContext()
  const {title, action, Icon, slug, endpoint=slug, choices, label, example, upload, image} = tool
  const resume = upload==='resume'
  const [input, setInput] = useState('')
  const [choice, setChoice] = useState(choices?.[0])
  const max = upload ? 100 : image ? 1000-Math.max(...choices.map(style=>tool.prompt('',style).length)) : 3800
  const fileLimit = import.meta.env.PROD ? 4 : resume ? 5 : 10
  const [file, setFile] = useState(null)
  const [queued, setQueued] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [content, setContent] = useState('')
  const api = useApi()
  const key = useRef(null)
  const active = useRef(null)
  useEffect(()=>()=>active.current?.abort(), [])
  const locked = upload && usage?.plan !== 'premium'
  const exhausted = !upload && usage?.plan==='free' && usage.used >= usage.limit
  const invalidFile = file && (!file.size || file.size > fileLimit*1048576 ||
    !(resume ? ['application/pdf'] : ['image/jpeg','image/png','image/webp']).includes(file.type))
  const valid = (!upload || (file && !invalidFile)) && (!label || !!input.trim()) &&
    (slug!=='remove-object' || /^[\p{L}\p{N}-]{1,100}$/u.test(input))

  async function submit(e) {
    e.preventDefault()
    if (!valid || locked || active.current || (exhausted && !key.current)) return
    const controller = new AbortController()
    active.current = controller
    setChecking(false)
    setError('')
    setContent('')
    setStatus(queueEnabled && queued ? 'Submitting' : upload ? 'Uploading' : 'Generating')
    try {
      let data
      if (upload) {
        data = new FormData()
        data.append(upload, file)
        if (label) data.append('object', input)
      } else data = {prompt:tool.prompt(input.trim(),choice)}
      key.current ??= crypto.randomUUID()
      const {signal} = controller
      let result = await api((queueEnabled && queued ? 'queue/' : 'ai/')+endpoint, {
        method:'POST', data, signal, headers:{'Idempotency-Key':key.current},
        onUploadProgress:upload ? event=>{
          if (event.total && event.loaded===event.total) setStatus(resume ? 'Reviewing resume' : 'Processing image')
        } : undefined
      })
      if (queueEnabled && queued) {
        const start = Date.now()
        const id = result.jobId
        do {
          setStatus(states[result.state] || 'Accepted')
          await new Promise(resolve=>setTimeout(resolve,1000))
          if (Date.now()-start > 120000) {
            setChecking(true)
            setError('Still pending. Retry to check the same job.')
            return
          }
          result = await api('queue/jobs/'+id, {signal})
        } while (states[result.state])
        if (result.state !== 'completed') {
          setError('Generation failed. Try again.')
          key.current = null
          return
        }
      }
      setContent(result.data)
      key.current = null
    } catch (err) {
      if (err.response?.status === 410 || err.response?.data?.operationFailed === true) key.current = null
      if (key.current && (!err.response || err.response.status===409 || err.response.status>=500)) setChecking(true)
      if (!controller.signal.aborted) setError(message(err))
    } finally {
      if (!controller.signal.aborted) reload()
      active.current = null
      setStatus('')
    }
  }

  function reset() { key.current = null; setError(''); setChecking(false) }
  return <>
    <div className="eyebrow">WORKSPACE / TOOLS</div>
    <h1>{title}</h1><p>{tool.description}</p>
    <div className="panels">
      <form className="card panel" onSubmit={submit} onChange={reset}>
        <fieldset disabled={!!status || locked}>
          {upload && <label className="drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{
            e.preventDefault()
            if (locked || active.current) return
            reset()
            const files = e.dataTransfer.files
            if (files.length!==1) { setFile(null); setError('Choose one file.'); return }
            setFile(files[0])
          }}><LuUpload/>{file?.name || (resume ? 'Choose resume' : 'Choose image')}
            <small>Drop here or browse · {resume ? 'PDF · first 10 pages' : 'PNG, JPEG or WebP'} · up to {fileLimit} MiB</small>
            <input type="file" aria-label={resume ? 'Resume PDF' : 'Source image'} accept={resume ? 'application/pdf' : 'image/png,image/jpeg,image/webp'}
              onChange={e=>{setFile(e.target.files[0]);e.target.value=''}}/>
          </label>}
          {file && !invalidFile && image && <Preview file={file}/>}
          {invalidFile && <p role="alert">Check the file type and size.</p>}
          {resume && <small>Extracted text goes to Gemini. Feedback saved in history may include personal details.</small>}
          {upload && image && <small>Cloudinary processes your image. Anyone with the result link may be able to view it.</small>}
          {label && <>
            <label>{label}
              <textarea required rows={upload ? 2 : 5} value={input} maxLength={max} placeholder={example} onChange={e=>setInput(e.target.value)}/>
            </label>
            <div className="row hint">
              <button type="button" className="row" onClick={()=>{reset();setInput(example)}}><LuLightbulb/> Use example</button>
              <small className="end">{input.length} / {max}</small>
            </div>
            {upload && input && !valid && file && <small>Use one word for the object.</small>}
          </>}
          {choices && <label>{tool.option}
            <select value={choice} onChange={e=>setChoice(e.target.value)}>
              {choices.map(item=><option key={item}>{item}</option>)}
            </select>
          </label>}
          {tool.queue && queueEnabled && <label className="row"><input type="checkbox" checked={queued}
            onChange={e=>setQueued(e.target.checked)}/> Background job (lab)</label>}
          <button className="button" disabled={!valid || (exhausted && !checking)}>{status || (error ? 'Retry' : action)} <LuArrowRight/></button>
        </fieldset>
        {usage === undefined ? <small role="status">Checking plan…</small> :
          usage === null ? <button type="button" onClick={()=>reload(true)}>Plan unavailable · Retry</button> :
          locked || exhausted ? <Link className="plan" to="/plans">{locked ? 'Premium required' : 'Free quota used'} · View plans</Link> :
          usage?.plan==='free' && <small>{usage.limit-usage.used} free generations left</small>}
        {error && <p role="alert">{error}</p>}
        {checking && <small>Retry keeps the same request. Check <Link to="/ai">history</Link> before starting a new one.</small>}
      </form>
      <section className="card panel result" aria-live="polite">
        <h2 className="row"><Icon/> Result</h2>
        {status ? <div role="status"><p>{status}…</p><small>Keep this tab open. Completed results are saved to history.</small>
          {image ? <div className="skeleton picture"/> : [85,97,78,90,100,65].map(w=>
            <div className="skeleton" key={w} style={{width:w+'%'}}/>)}
        </div> : content ? <Result image={image} content={content}/> :
          <div className="empty"><span className="symbol"><LuFile/></span><strong>Your result will appear here</strong>
            <small>Find it later in your creation history.</small></div>}
      </section>
    </div>
  </>
}
