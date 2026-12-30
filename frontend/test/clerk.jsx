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
  openUserProfile:()=>window.alert('Test profile')
})
export const SignIn = ({forceRedirectUrl}) => <div data-destination={forceRedirectUrl}>Test login</div>
export const UserButton = () => <span className="symbol">A</span>
export const PricingTable = () => <div>Test pricing</div>
