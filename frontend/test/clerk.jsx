/* eslint-disable react-refresh/only-export-components */
const getToken = async () => 'synthetic'
export const useAuth = () => ({getToken})
export const useUser = () => ({
  isLoaded:!location.search.includes('unavailable'),
  user:location.search.includes('guest') || location.search.includes('unavailable') ? null : {id:'synthetic'}
})
export const ClerkProvider = ({children}) => children
export const useClerk = () => ({
  status:location.search.includes('unavailable') ? 'error' : 'ready',
  __internal_environment:{commerceSettings:{billing:{user:{
    enabled:!location.search.includes('billing-off'),
    hasPaidPlans:!location.search.includes('free-only') && !location.search.includes('billing-off')
  }}}},
  openUserProfile:()=>window.alert('Test profile')
})
export const SignIn = ({forceRedirectUrl, signUpUrl, withSignUp, transferable}) =>
  <div data-destination={forceRedirectUrl} data-combined={withSignUp} data-transfer={transferable}
    data-signup={signUpUrl}>Test login</div>
export const SignUp = ({forceRedirectUrl, signInUrl}) =>
  <div data-destination={forceRedirectUrl} data-login={signInUrl}>Test registration</div>
export const UserButton = () => <span className="symbol">A</span>
export const PricingTable = () => <div>Test pricing</div>
