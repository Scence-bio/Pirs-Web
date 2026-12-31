import { readFileSync } from 'node:fs'

/**
 * Until 31 December 2026 Pirs was at scence-bio.github.io/Pirs-Web. A browser that
 * opened it there keeps that version and cannot renew it any more: the worker's own
 * file is behind a redirect now, and browsers refuse that. The kept version does not
 * hold all of its files, though, and the missing ones are asked for here. Each of
 * their names gets a file that removes the old version and takes the visitor to
 * this address. They stay, because somebody may come back after a long time.
 *
 * earlierVersions.json lists the names from every version published there, under
 * what other files import from them.
 */
const names = JSON.parse(readFileSync(new URL('./earlierVersions.json', import.meta.url), 'utf8'))

export const earlierFiles = Object.values(names)
  .flat()
  .map((name) => `assets/${name}.js`)

/** Runs in the old version's page. */
function leave() {
  if (location.hostname !== 'scence-bio.github.io') return

  const path = location.pathname.replace(/^\/Pirs-Web/, '') || '/'
  const to = new URL(path + location.search + location.hash, 'https://pirs.biio.dev')

  // Whoever is joining a game, or waits in its lobby, keeps the code.
  let pin
  if (path === '/') {
    pin = [...document.querySelectorAll('input:not([type=password])')]
      .map((field) => field.value)
      .find((value) => /^\d{6}$/.test(value))
  } else if (path === '/lobby' || path === '/play') {
    try {
      const game = JSON.parse(sessionStorage.getItem('pirs-session') || localStorage.getItem('pirs-session'))
      if (game?.role === 'player') pin = game.pin
    } catch {
      /* storage unavailable */
    }
  }
  if (pin) {
    to.pathname = '/'
    to.search = `?pin=${pin}`
    to.hash = ''
  }

  // Other projects share this origin, so only what belongs to Pirs is removed.
  const removed = Promise.all([
    navigator.serviceWorker?.getRegistration().then((worker) => worker?.unregister()),
    window.caches?.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key.startsWith('pirs-') || key.includes('/Pirs-Web/')).map((key) => caches.delete(key)),
      ),
    ),
  ]).catch(() => {})
  Promise.race([removed, new Promise((done) => setTimeout(done, 1500))]).then(() => location.replace(to))
}

/** The old page goes on running until it is left, so what it imports has to exist. */
function source(exported) {
  const list = exported.split(' ').map((name) => `nothing as ${name}`)
  return `;(${leave})()\nconst nothing = () => null\nexport { ${list.join(', ')} }\n`
}

export default function earlierVersions() {
  return {
    name: 'pirs-earlier-versions',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const [exported, files] of Object.entries(names)) {
        for (const file of files) {
          const fileName = `assets/${file}.js`
          if (!bundle[fileName]) this.emitFile({ type: 'asset', fileName, source: source(exported) })
        }
      }
    },
  }
}
