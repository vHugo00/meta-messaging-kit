import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { readSignupConfig } from './lib/config.ts'
import { readLoginReturn } from './lib/loginReturn.ts'
import './styles.css'

const loginReturn = readLoginReturn(window.location.search)
// An error is told once. A choice stays in the address, so that a reload does not lose it.
if (loginReturn?.kind === 'failed') {
  window.history.replaceState(null, '', window.location.pathname)
}

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App signupConfig={readSignupConfig(import.meta.env)} loginReturn={loginReturn} />
    </StrictMode>,
  )
}
