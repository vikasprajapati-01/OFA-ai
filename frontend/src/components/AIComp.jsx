import { Link } from 'react-router-dom'
import { LuArrowUpRight } from 'react-icons/lu'
import { AiToolsData } from '../assets/data'

export default function AIComp({compact=false}) {
  return <section className={compact ? '' : 'wrap section'} id="tools">
    {!compact && <><div className="eyebrow">THE TOOLKIT</div><h2>What would you like to make?</h2></>}
    <div className="tools">
      {AiToolsData.map(({title, slug, description, Icon, upload}) =>
        <Link to={'/ai/'+slug} className="card tile" key={slug}>
          <div className="row"><span className="symbol"><Icon/></span>{upload && <small>Premium</small>}<LuArrowUpRight className="end"/></div>
          <h3>{title}</h3><p>{description}</p>
        </Link>)}
    </div>
  </section>
}
