import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { markDeviceClass } from './lib/adaptive'
import { getDb, prefetchDb } from './lib/firebase'
import { startFonts } from './lib/fonts'
import { idle } from './lib/idle'
import { leaveEarlierAddress } from './lib/newAddress'
import { loadSession } from './lib/session'
import { afterSettled, markSettled } from './lib/settle'

const CHUNK_RELOAD_KEY = 'pirs-chunk-reload'

/**
 * A new deploy takes over open pages at once (the service worker skips waiting),
 * and GitHub Pages no longer serves the old route files, so a page opened before
 * the deploy fails to load its next lazy route. Load the new build instead of
 * leaving a blank screen. The time stamp stops a reload loop when a file is
 * missing for some other reason; without storage there is no guard, so the
 * error is left to show.
 */
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0
    if (Date.now() - last < 10000) return
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  } catch {
    return
  }
  event.preventDefault()
  // GitHub Pages has no route fallback of its own; only the service worker serves
  // index.html for paths like /lobby, so without one start from the app's root.
  if (navigator.serviceWorker?.controller) window.location.reload()
  else window.location.assign(import.meta.env.BASE_URL)
})

/** Android Chrome: keep join/auth forms above the soft keyboard */
function trackKeyboardInset() {
  const root = document.documentElement
  const vv = window.visualViewport
  if (!vv) {
    root.style.setProperty('--kb-inset', '0px')
    return
  }
  const sync = () => {
    const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
    root.style.setProperty('--kb-inset', `${inset}px`)
    root.classList.toggle('kb-open', inset > 80)
  }
  vv.addEventListener('resize', sync, { passive: true })
  vv.addEventListener('scroll', sync, { passive: true })
  window.addEventListener('orientationchange', () => window.setTimeout(sync, 250), {
    passive: true,
  })
  sync()
}

function storedLocale() {
  try {
    return localStorage.getItem('pirs-locale') || 'ckb'
  } catch {
    return 'ckb'
  }
}

markDeviceClass()
trackKeyboardInset()

// A join link or a game in progress needs Firestore at once. The home page
// fetches it once painted, so a join is quick, and then counts as settled.
const joinLink = new URLSearchParams(window.location.search).has('pin')
if (joinLink || loadSession()) {
  prefetchDb()
} else {
  idle(() => {
    const settle = () => idle(markSettled)
    getDb().then(settle, settle)
  }, 1500)
}

startFonts(storedLocale())

// The offline copy fetches the app shell once more, so it waits for the game.
afterSettled(() =>
  idle(() => {
    import('virtual:pwa-register')
      .then(({ registerSW }) => registerSW({ immediate: true }))
      .catch(() => {})
  }),
)

leaveEarlierAddress().then((leaving) => {
  if (leaving) return
  const root = document.getElementById('root')
  root.replaceChildren()
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
