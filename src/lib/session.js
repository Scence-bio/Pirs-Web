import { hasFirebase } from './firebase'

/**
 * The game this tab takes part in. Each tab keeps its own copy, so a host in
 * one tab and a player in another are still who they were after a reload.
 * A shared copy lets a new tab, or a phone that dropped the page, pick the
 * last game up again.
 */

export const SESSION_KEY = 'pirs-session'
const KEY = SESSION_KEY

function parse(raw) {
  try {
    const s = JSON.parse(raw || 'null')
    if (!s || (s.role !== 'host' && s.role !== 'player')) return null
    if (!/^\d{6}$/.test(String(s.pin)) || !s.playerId) return null
    // Online, a player's answers are checked against the seat key; a seat without it is unusable.
    if (s.role === 'player' && hasFirebase && !/^[0-9a-f]{32}$/.test(s.seatKey || '')) return null
    return s
  } catch {
    return null
  }
}

function read(storage) {
  try {
    return storage.getItem(KEY)
  } catch {
    return null
  }
}

function write(storage, value) {
  try {
    if (value === null) storage.removeItem(KEY)
    else storage.setItem(KEY, value)
  } catch {
    /* storage unavailable */
  }
}

const sameGame = (a, b) => Boolean(a && b && a.pin === b.pin && a.role === b.role && a.playerId === b.playerId)

/** This tab's game; a tab that has none of its own yet takes the last one played on the device. */
export function loadSession() {
  const own = read(sessionStorage)
  // "null" marks a tab that left its game: it must not take another tab's game on reload.
  if (own !== null) return parse(own)
  return parse(read(localStorage))
}

/** The game last joined or hosted on this device, by any of its tabs. */
export function loadSharedSession() {
  return parse(read(localStorage))
}

/** Keeps this tab's game; leaving it clears the shared copy only if that copy is this same game. */
export function saveSession(session, previous) {
  if (session) {
    const raw = JSON.stringify(session)
    write(sessionStorage, raw)
    write(localStorage, raw)
    return
  }
  write(sessionStorage, 'null')
  if (sameGame(parse(read(localStorage)), previous)) write(localStorage, null)
}
