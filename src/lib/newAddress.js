import { loadSession } from './session'

const EARLIER_HOST = 'scence-bio.github.io'
const EARLIER_PATH = /^\/Pirs-Web\/?/
const ADDRESS = 'https://pirs.biio.dev'
const WAIT = 1500

/**
 * The game moves to pirs.biio.dev. A browser that holds the offline copy of the
 * earlier address never meets the redirect there, so the page itself goes on as
 * soon as the new address answers. A game in progress is not interrupted: its
 * seat lives in this address's storage.
 *
 * Resolves to true when the page is on its way out and nothing should start.
 */
export async function leaveEarlierAddress() {
  if (window.location.hostname !== EARLIER_HOST || loadSession()) return false

  const answers = fetch(`${ADDRESS}/favicon.svg`, { cache: 'no-store' }).then((response) => response.ok)
  const tooLate = new Promise((resolve) => setTimeout(resolve, WAIT, false))
  const ready = await Promise.race([answers.catch(() => false), tooLate])
  if (!ready) return false

  const { pathname, search, hash } = window.location
  window.location.replace(`${ADDRESS}${pathname.replace(EARLIER_PATH, '/')}${search}${hash}`)
  return true
}
