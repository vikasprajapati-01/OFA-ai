import Markdown from 'react-markdown'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { LuCopy, LuDownload } from 'react-icons/lu'

export default function Result({image,content}) {
  const [busy,setBusy] = useState(false)
  const [failed,setFailed] = useState(false)
  if (image && !/^https:\/\/res\.cloudinary\.com\//i.test(content) &&
      !(import.meta.env.DEV && content.startsWith('data:image/png;base64,')))
    return <p role="alert">This image address is unavailable.</p>
  async function copy() {
    try { await navigator.clipboard.writeText(content); toast.success('Copied',{id:'copy'}) }
    catch { toast.error('Select the text to copy it manually.',{id:'copy'}) }
  }
  async function download() {
    setBusy(true)
    try {
      const response = await fetch(content, {signal: AbortSignal.timeout(30000)})
      if (!response.ok) throw Error()
      const blob = await response.blob()
      if (!/^image\/(png|jpeg|webp)$/.test(blob.type)) throw Error()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = 'ofa-image.' + blob.type.split('/')[1]
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href), 10000)
    } catch { toast.error('Download unavailable. Open the image to save it.',{id:'download'}) }
    finally { setBusy(false) }
  }
  return <>
    <div className="row resultActions">
      {image && <a href={content} target="_blank" rel="noreferrer">Open image</a>}
      <button className="button compact outline end" disabled={busy} onClick={image ? download : copy}>
        {image ? <><LuDownload/> Download</> : <><LuCopy/> Copy</>}
      </button>
    </div>
    {image ? failed ? <p role="alert">Image unavailable. <button onClick={()=>setFailed(false)}>Reload image</button></p> :
      <img className="output" alt="Generated result" src={content} onError={()=>setFailed(true)}/> :
      <div className="markdown"><Markdown disallowedElements={['img']}>{content}</Markdown></div>}
  </>
}
