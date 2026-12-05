import { getDb, hasFirebase } from './firebase'
import { randomKey } from './roomModel'

/**
 * Question timers run on the Firestore server clock. Phone clocks are often
 * seconds (sometimes minutes) off, and a timer computed from the host's clock
 * on another device would end early or late. `serverNow()` is this device's
 * best estimate of the server time.
 */

const RESYNC_AFTER_MS = 5 * 60 * 1000
// A measurement stuck on a dead line must not hold the timers forever.
const MEASURE_TIMEOUT_MS = 12000
const CLOCK_ID_KEY = 'pirs-clock-id'
// Firestore closes its write channel after a minute without writes; this leaves a margin.
const WRITES_CLOSE_AFTER_MS = 55 * 1000

let offsetMs = 0
let lastSync = 0
let inflight = null
let clockId = null
let lastWriteAt = 0
// The first measurement has finished (or failed): timers may end questions.
let settled = !hasFirebase
const settleListeners = new Set()

export function serverNow() {
  return Date.now() + offsetMs
}

/**
 * A timestamp the server has already committed cannot lie in the future, so
 * every one we receive is a lower bound for the server clock.
 */
export function noteServerTime(ms) {
  if (!Number.isFinite(ms)) return
  const floor = ms - Date.now()
  if (floor > offsetMs) offsetMs = floor
}

/**
 * Whether this device has measured the server clock (or tried and failed, so
 * its own clock must do). Until then a question's end may still move: a phone
 * that runs ahead would otherwise end every question early.
 */
export function isClockSettled() {
  return settled
}

/** Calls `fn` once when the clock settles; returns a function that cancels it. */
export function onClockSettled(fn) {
  if (settled) {
    fn()
    return () => {}
  }
  settleListeners.add(fn)
  return () => settleListeners.delete(fn)
}

function settle() {
  if (settled) return
  settled = true
  const waiting = [...settleListeners]
  settleListeners.clear()
  waiting.forEach((fn) => fn())
}

/** A random id per device, so measuring the clock needs no sign-in. */
function deviceClockId() {
  if (clockId) return clockId
  try {
    clockId = localStorage.getItem(CLOCK_ID_KEY)
  } catch {
    clockId = null
  }
  if (!/^[0-9a-f]{32}$/.test(clockId || '')) {
    clockId = randomKey()
    try {
      localStorage.setItem(CLOCK_ID_KEY, clockId)
    } catch {
      /* storage unavailable: keep it for this page only */
    }
  }
  return clockId
}

/** Notes that this page has just sent a write, which keeps the write channel open a minute. */
export function noteWrite() {
  lastWriteAt = Date.now()
}

/**
 * Keeps the write channel open while a player may still answer. Reopening it
 * costs two round trips before the next write leaves, so an answer sent after
 * a long wait in the lobby would be stamped later and earn fewer points. A
 * small write on this device's clock document goes out instead, when a question
 * starts after such a wait or before the channel would close during it.
 * It ends by itself at `until` (server time), when no answer can be sent any
 * more: a question left open by a host who went away costs no writes.
 * Returns a function that stops it.
 */
export function keepWritesOpen(until = Number.POSITIVE_INFINITY) {
  if (!hasFirebase) return () => {}
  let timer = 0
  let stopped = false
  const check = () => {
    if (stopped || serverNow() >= until) return
    const quiet = Date.now() - lastWriteAt
    if (quiet >= WRITES_CLOSE_AFTER_MS) {
      noteWrite()
      Promise.all([getDb(), import('firebase/firestore')])
        .then(([db, { doc, serverTimestamp, setDoc }]) =>
          setDoc(doc(db, 'clocks', deviceClockId()), { at: serverTimestamp() }),
        )
        .catch((err) => console.warn('[clock]', err?.message))
    }
    timer = window.setTimeout(check, WRITES_CLOSE_AFTER_MS - (Date.now() - lastWriteAt))
  }
  check()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

async function measureOffset() {
  const [db, { doc, getDocFromServer, serverTimestamp, setDoc }] = await Promise.all([
    getDb(),
    import('firebase/firestore'),
  ])
  const ref = doc(db, 'clocks', deviceClockId())
  let best = null
  // The first round trip also opens the connection, so take the faster sample.
  for (let i = 0; i < 2; i++) {
    const sent = Date.now()
    noteWrite()
    await setDoc(ref, { at: serverTimestamp() })
    const acked = Date.now()
    const snap = await getDocFromServer(ref)
    const at = snap.get('at')?.toMillis?.()
    if (!Number.isFinite(at)) continue
    const rtt = acked - sent
    if (!best || rtt < best.rtt) best = { rtt, offset: at - (sent + acked) / 2 }
  }
  return best ? best.offset : null
}

function withTimeout(promise, ms) {
  let id = 0
  const timeout = new Promise((_, reject) => {
    id = setTimeout(() => reject(new Error('clock_timeout')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(id))
}

export function syncServerClock({ force = false } = {}) {
  if (!hasFirebase) return Promise.resolve(0)
  if (inflight) return inflight
  if (!force && lastSync && Date.now() - lastSync < RESYNC_AFTER_MS) {
    return Promise.resolve(offsetMs)
  }
  inflight = withTimeout(measureOffset(), MEASURE_TIMEOUT_MS)
    .then((offset) => {
      if (offset !== null) {
        offsetMs = offset
        lastSync = Date.now()
      }
      return offsetMs
    })
    .catch((err) => {
      console.warn('[clock]', err?.message)
      return offsetMs
    })
    .finally(() => {
      inflight = null
      settle()
    })
  return inflight
}
