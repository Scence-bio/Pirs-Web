import { conditions } from './adaptive'
import { idle } from './idle'
import { afterSettled } from './settle'

/**
 * Webfonts that never get in the game's way.
 *
 * Through CSS a font downloads the moment some text needs it: on a slow line
 * that competed with joining a room, and a font that arrived mid-question
 * moved the answers under a finger. Here the faces the chosen language needs
 * are downloaded first and switched on only while no question timer is on
 * screen. Every other subset (other scripts, rarer letters) is registered to
 * download by itself if some text ever needs it. With data saver on, the
 * system fonts stay.
 */

const LOADED_KEY = 'pirs-fonts'
const CALM_CHECK_MS = 500

const scriptOf = (locale) => (locale === 'en' ? 'latin' : 'arabic')

/** Scripts whose fonts this device has downloaded before, so they come from the cache. */
function loadedScripts() {
  try {
    return (localStorage.getItem(LOADED_KEY) || '').split(' ').filter(Boolean)
  } catch {
    return []
  }
}

function rememberLoaded(script) {
  const scripts = new Set(loadedScripts())
  scripts.add(script)
  try {
    localStorage.setItem(LOADED_KEY, [...scripts].join(' '))
  } catch {
    /* storage unavailable: the next visit waits again */
  }
}

/** Switching fonts while a question timer runs would move the answers; wait until it is gone. */
function whenCalm(fn) {
  if (!document.querySelector('.timer-ring')) fn()
  else window.setTimeout(() => whenCalm(fn), CALM_CHECK_MS)
}

async function install(script) {
  const { FACES } = await import('./fontFaces')
  const faces = FACES.map((f) => ({
    script: f.script,
    face: new FontFace(f.family, `url(${JSON.stringify(f.src)}) format("woff2")`, {
      weight: f.weight,
      style: 'normal',
      display: 'swap',
      unicodeRange: f.unicodeRange,
    }),
  }))
  const needed = faces.filter((f) => f.script === script)
  const results = await Promise.allSettled(needed.map((f) => f.face.load()))
  if (results.every((r) => r.status === 'fulfilled')) rememberLoaded(script)
  // All at once, in style-sheet order; faces that failed are skipped by the browser.
  whenCalm(() => faces.forEach((f) => document.fonts.add(f.face)))
}

let started = false

/** Starts the webfonts for `locale` at the right moment for this device and line. */
export function startFonts(locale) {
  if (started || typeof document === 'undefined' || !document.fonts || typeof FontFace !== 'function') return
  started = true
  const { saveData, slowNetwork } = conditions()
  if (saveData) return
  const script = scriptOf(locale)
  const run = () => {
    install(script).catch((err) => console.warn('[fonts]', err?.message || err))
  }
  // Fonts fetched before come from the cache: nothing to share the line with.
  if (loadedScripts().includes(script)) run()
  else if (slowNetwork) afterSettled(run)
  else idle(run)
}
