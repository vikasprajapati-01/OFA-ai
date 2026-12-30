import { PricingTable, useClerk, useUser } from '@clerk/react'
import { Component } from 'react'
import ClerkLoadingState from './ClerkLoadingState'
import { Link } from 'react-router-dom'
import { LuArrowUpRight, LuCheck, LuLockKeyhole } from 'react-icons/lu'
import { AiToolsData } from '../assets/data'

function PlanOverview({user}) {
  return <div className="planOverview">
    <article className="card">
      <h3>Free</h3>
      <p>10 generations shared across these tools</p>
      <ToolList tools={AiToolsData.filter(tool=>!tool.upload)}/>
      <Link className="button compact" to="/ai">{user ? 'Open workspace' : 'Sign in to start'} <LuArrowUpRight/></Link>
    </article>
    <article className="card">
      <h3>Premium</h3>
      <p>Everything in Free, plus these tools</p>
      <ToolList tools={AiToolsData.filter(tool=>tool.upload)}/>
      <small className="row"><LuLockKeyhole aria-hidden="true"/>Upgrades are currently unavailable.</small>
    </article>
  </div>
}

function ToolList({tools}) {
  return <ul>{tools.map(tool=>
    <li className="row" key={tool.slug}><LuCheck aria-hidden="true"/>{tool.title}</li>)}</ul>
}

function PricingError() {
  return <p role="alert">Pricing is unavailable. <button onClick={()=>location.reload()}>Reload plans</button></p>
}

class PricingBoundary extends Component {
  state = {failed:false}
  static getDerivedStateFromError() { return {failed:true} }
  render() { return this.state.failed ? <PricingError/> : this.props.children }
}

export default function Plans({dedicated=false}) {
  const {user, isLoaded} = useUser()
  const clerk = useClerk()
  // Clerk already loads these flags at startup. If the SDK stops exposing
  // them, defer to PricingTable instead of assuming billing is disabled.
  const billing = clerk.__internal_environment?.commerceSettings?.billing?.user
  const showOverview = isLoaded && (billing?.enabled === false || billing?.hasPaidPlans === false)
  const manage = user && billing?.enabled !== false &&
    <button onClick={()=>clerk.openUserProfile()}>Manage subscription</button>
  const Heading = dedicated ? 'h1' : 'h2'
  return <section id="plans" className="wrap section">
    <div className="eyebrow">PLANS</div><Heading>Start with 10 free generations.</Heading>
    {showOverview ? <><PlanOverview user={user}/>{manage}</> : <>
      <p>Use them for articles, titles or images. Premium also unlocks background removal, object removal and resume feedback.</p>
      <div className="row planActions">
        {!dedicated && <Link to="/plans">Compare plans</Link>}
        {manage}
        {dedicated && <Link to="/ai">{user ? 'Back to workspace' : 'Sign in'}</Link>}
      </div>
      <div className="pricing">
        <PricingBoundary>
          {isLoaded ? <PricingTable for="user" newSubscriptionRedirectUrl="/ai" fallback={<ClerkLoadingState plans/>}/>
            : <ClerkLoadingState plans/>}
        </PricingBoundary>
      </div>
    </>}
  </section>
}
