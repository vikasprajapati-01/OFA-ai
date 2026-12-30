import { PricingTable, useClerk, useUser } from '@clerk/react'
import { Component, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

function PricingError() {
  return <p role="alert">Pricing is unavailable. <button onClick={()=>location.reload()}>Reload plans</button></p>
}

class PricingBoundary extends Component {
  state = {failed:false}
  static getDerivedStateFromError() { return {failed:true} }
  render() { return this.state.failed ? <PricingError/> : this.props.children }
}

function LoadingPlans() {
  const [slow,setSlow] = useState(false)
  useEffect(()=>{
    const timer = setTimeout(()=>setSlow(true),15000)
    return ()=>clearTimeout(timer)
  },[])
  return slow ? <PricingError/> : <div className="skeleton loading" role="status" aria-label="Loading plans"/>
}

export default function Plans({dedicated=false}) {
  const {user} = useUser()
  const {openUserProfile} = useClerk()
  const Heading = dedicated ? 'h1' : 'h2'
  return <section id="plans" className="wrap section">
    <div className="eyebrow">PLANS</div><Heading>Start with 10 free generations.</Heading>
    <p>Use them for articles, titles or images. Premium also unlocks background removal, object removal and resume feedback.</p>
    <div className="row planActions">
      {!dedicated && <Link to="/plans">Compare plans</Link>}
      {user && <button onClick={()=>openUserProfile()}>Manage subscription</button>}
      {dedicated && <Link to="/ai">{user ? 'Back to workspace' : 'Sign in'}</Link>}
    </div>
    <div className="pricing">
      <PricingBoundary>
        <PricingTable for="user" newSubscriptionRedirectUrl="/ai" fallback={<LoadingPlans/>}/>
      </PricingBoundary>
    </div>
  </section>
}
