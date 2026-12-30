import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { LuPlay, LuArrowRight, LuX, LuFeather, LuChevronRight } from 'react-icons/lu'

function Coast() {
  return <svg className="coast" viewBox="0 0 480 185" role="img" aria-label="Illustrated sailboat off the Amalfi Coast">
    <rect width="480" height="185" fill="#f6e6c9"/>
    <circle cx="295" cy="75" r="48" fill="#ef985d"/>
    <path fill="#aec9b9" d="M0 43Q42 12 130 71T245 95Q310 74 328 80T480 46V150H0Z"/>
    <path fill="#72aaa0" d="M0 59Q72 34 155 89T292 112L480 97V130H0Z"/>
    <path fill="#36897f" d="M0 115H480V185H0Z"/>
    <path fill="#1a6356" d="M0 0Q35 5 51 62T126 112L187 126L0 151ZM480 34Q456 54 443 77T390 119L480 125Z"/>
    <path fill="#123f36" d="M0 74Q46 57 70 107T118 153L194 185H0ZM480 92Q448 95 426 141L342 185H480Z"/>
    {[75,96,117,138].map((x,i)=><g key={x} transform={`translate(${x} ${86+i*7})`}>
      <rect x="-11" width="21" height="22" fill={i%2 ? '#f9d290' : '#fff5da'}/><path d="M-13 0L0 -9L12 0" fill="#c86b47"/>
      <path d="M-6 7h4v6h-4zm9 0h4v6H3z" fill="#173e37"/>
    </g>)}
    <path d="M196 39l6 3 6-5m7 11 5 2 6-4m147-10 4 2 6-5" stroke="#27443f" strokeWidth="1.6" fill="none"/>
    <path d="M273 144h38l-7 6h-25Z" fill="#133830"/><path fill="#fff9ea" d="M293 100v41h-18zm3 9 13 32h-13Z"/>
    <path d="M225 129h32m-92 14h42m111-6h37m-112 25h53m-74-9h15m71 0h9m-10 18h31" stroke="#b4d8c4" strokeWidth="2"/>
  </svg>
}

const samples = [
  ['Choose a topic', 'Plan a two-day trip along the Amalfi Coast by ferry, starting in Salerno.'],
  ['Write an article', 'Take the first ferry to Amalfi and walk to Atrani for breakfast. Save the second day for Positano, when you can arrive before the crowds.'],
  ['Try a headline', 'Two Days on the Amalfi Coast, No Car Required'],
]

export default function Hero() {
  const dialog = useRef(null)
  const [step, setStep] = useState(0)
  return <section className="wrap hero">
    <div>
      <div className="eyebrow">OFA / AI WORKSPACE</div>
      <h1>Write, design<br/>and <em>refine.</em></h1>
      <p>Draft an article, edit a photo or get a second look at your resume. Keep every result in one workspace.</p>
      <div className="row actions">
        <Link to="/ai" className="button">Start creating <LuArrowRight/></Link>
        <button className="button outline" onClick={()=>{setStep(0); dialog.current.showModal()}}><LuPlay/> Watch demo</button>
      </div>
      <small>10 free generations across writing and image creation.</small>
    </div>
    <div className="preview">
      <div className="row"><LuFeather/> Article writer <span className="tag end">Sample draft</span></div>
      <Coast/>
      <h2>Two days on the Amalfi Coast</h2>
      <p>Skip the rental car. The best view of these pastel villages is from the water, with salt in the air and a ferry ticket in your pocket.</p>
    </div>
    <dialog ref={dialog} aria-labelledby="walkthrough">
      <div className="row"><span className="eyebrow">SAMPLE · {step+1} / 3</span>
        <button onClick={()=>dialog.current.close()} className="icon end" aria-label="Close demo"><LuX/></button></div>
      <Coast/>
      <h2 id="walkthrough">{samples[step][0]}</h2>
      <p>{samples[step][1]}</p>
      <div className="row">
        <button className="button outline" disabled={!step} onClick={()=>setStep(step-1)}>Back</button>
        {step<2 ? <button className="button end" onClick={()=>setStep(step+1)}>Next <LuChevronRight/></button> :
        <Link className="button end" to="/ai/generate-article">Try article writer</Link>}
      </div>
    </dialog>
  </section>
}
