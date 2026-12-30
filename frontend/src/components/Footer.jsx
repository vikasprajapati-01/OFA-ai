import { Link } from 'react-router-dom'

export default function Footer() {
  return <footer className="row wrap"><Link to="/">OFA AI</Link><a className="end" href="/#tools">Tools</a><Link to="/plans">Plans</Link></footer>
}
