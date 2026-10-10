import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { GeneratorPopup } from './screens/GeneratorPopup'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {location.hash === '#generator' ? <GeneratorPopup /> : <App />}
  </StrictMode>,
)
