import { lazy, Suspense } from 'react'
import { Link, Route, Routes } from 'react-router-dom'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import Plans from './components/Plans'
import { Toaster } from 'react-hot-toast'
import Home from './pages/Home'
import Layout from './pages/Layout'
import Dashboard from './pages/Dashboard'
import { AiToolsData } from './assets/data'

const ToolPage = lazy(()=>import('./pages/ToolPage'))

export default function App() {
  return <>
    <Toaster/>
    <Suspense fallback={<div className="wrap loading skeleton" aria-label="Opening workspace"/>}>
    <Routes>
      <Route path="/" element={<Home/>}/>
      <Route path="/login" element={<Layout authPage="login"/>}/>
      <Route path="/sign-up" element={<Layout authPage="sign-up"/>}/>
      <Route path="/plans" element={<><Navbar/><main><Plans dedicated/></main><Footer/></>}/>
      <Route path="/ai" element={<Layout/>}>
        <Route index element={<Dashboard/>}/>
        {AiToolsData.map(tool=><Route key={tool.slug} path={tool.slug} element={<ToolPage key={tool.slug} tool={tool}/>}/>)}
      </Route>
      <Route path="*" element={<><Navbar/><main className="wrap section"><h1>404 · Page not found</h1>
        <Link to="/">Return home</Link></main></>}/>
    </Routes>
    </Suspense>
  </>
}
