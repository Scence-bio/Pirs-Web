import { questionTimeLimit } from '../data/quizzes'
import { ROOM_TTL_MS, cleanName, makePin, playerIdForName, roundPoints } from './roomModel'

/**
 * Rooms for builds without Firebase: one object per room in localStorage,
 * shared between tabs of the same browser. The stored object is the view the
 * pages render.
 */

const ROOM_PREFIX = 'pirs-room-'
const CHANNEL = 'pirs-kahoot'
const POLL_MS = 1500

let sharedChannel = null
function getChannel() {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(CHANNEL)
    } catch {
      return null
    }
  }
  return sharedChannel
}

// BroadcastChannel and storage events skip the tab that wrote, so listeners
// in this tab are told directly.
const tabListeners = new Map()

function notifyTab(pin, room) {
  tabListeners.get(pin)?.forEach((fn) => fn(room))
}

function readRoom(pin) {
  try {
    const raw = localStorage.getItem(ROOM_PREFIX + pin)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeRoom(room) {
  const raw = JSON.stringify(room)
  localStorage.setItem(ROOM_PREFIX + room.pin, raw)
  try {
    getChannel()?.postMessage({ type: 'room', pin: room.pin, raw })
  } catch {
    /* ignore */
  }
  notifyTab(room.pin, room)
}

function removeRoom(pin) {
  localStorage.removeItem(ROOM_PREFIX + pin)
  try {
    getChannel()?.postMessage({ type: 'removed', pin })
  } catch {
    /* ignore */
  }
  notifyTab(pin, null)
}

function pruneOldRooms() {
  const cutoff = Date.now() - ROOM_TTL_MS
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (!key?.startsWith(ROOM_PREFIX)) continue
      const room = readRoom(key.slice(ROOM_PREFIX.length))
      if (!room || (room.updatedAt || room.createdAt || 0) < cutoff) localStorage.removeItem(key)
    }
  } catch {
    /* storage unavailable */
  }
}

function update(pin, updater) {
  const current = readRoom(pin)
  if (!current) return null
  const next = updater(current)
  if (!next || next === current) return current
  const stamped = { ...next, updatedAt: Date.now() }
  writeRoom(stamped)
  return stamped
}

function subscribe(pin, _session, { onView, onMissing }) {
  let lastRaw = null
  let missing = false
  let alive = true

  const deliver = (room) => {
    if (!alive) return
    if (!room) {
      lastRaw = null
      if (!missing) {
        missing = true
        onMissing()
      }
      return
    }
    missing = false
    const raw = JSON.stringify(room)
    if (raw === lastRaw) return
    lastRaw = raw
    onView(room)
  }

  const parse = (raw) => {
    try {
      return JSON.parse(raw)
    } catch {
      return undefined
    }
  }

  const onStorage = (e) => {
    if (e.key !== ROOM_PREFIX + pin) return
    if (e.newValue === null) deliver(null)
    else {
      const room = parse(e.newValue)
      if (room) deliver(room)
    }
  }
  window.addEventListener('storage', onStorage)

  const channel = getChannel()
  const onMessage = (ev) => {
    if (ev.data?.pin !== pin) return
    if (ev.data.type === 'removed') deliver(null)
    else if (typeof ev.data.raw === 'string') {
      const room = parse(ev.data.raw)
      if (room) deliver(room)
    }
  }
  channel?.addEventListener('message', onMessage)

  if (!tabListeners.has(pin)) tabListeners.set(pin, new Set())
  tabListeners.get(pin).add(deliver)

  const pollId = window.setInterval(() => {
    if (document.visibilityState !== 'hidden') deliver(readRoom(pin))
  }, POLL_MS)

  queueMicrotask(() => deliver(readRoom(pin)))

  return () => {
    alive = false
    window.removeEventListener('storage', onStorage)
    channel?.removeEventListener('message', onMessage)
    tabListeners.get(pin)?.delete(deliver)
    clearInterval(pollId)
  }
}

async function createRoom({ quiz }) {
  pruneOldRooms()
  let pin = null
  for (let i = 0; i < 20 && !pin; i++) {
    const candidate = makePin()
    if (!readRoom(candidate)) pin = candidate
  }
  if (!pin) throw new Error('pin_unavailable')
  const now = Date.now()
  const room = {
    pin,
    quizId: quiz.id,
    quiz,
    status: 'lobby',
    questionIndex: 0,
    questionStartedAt: null,
    players: [],
    answers: {},
    scoredIndex: -1,
    soundEnabled: quiz.soundEnabled !== false,
    codeOnly: quiz.codeOnly === true,
    createdAt: now,
    updatedAt: now,
  }
  writeRoom(room)
  return { pin, view: room }
}

async function join(pin, rawName) {
  const name = cleanName(rawName)
  if (!name) return { ok: false, error: 'name' }
  if (!readRoom(pin)) return { ok: false, error: 'not_found' }
  const playerId = playerIdForName(name)

  // One browser is one device here, so the same name resumes its seat.
  let outcome = { ok: false, error: 'not_found' }
  const next = update(pin, (r) => {
    const seated = r.players.find((p) => p.id === playerId)
    if (seated) {
      outcome = { ok: true, playerId, name: seated.name, rejoined: true }
      return r
    }
    if (r.status !== 'lobby') {
      outcome = { ok: false, error: 'started' }
      return r
    }
    outcome = { ok: true, playerId, name }
    return { ...r, players: [...r.players, { id: playerId, name, score: 0 }] }
  })
  if (!next || !outcome.ok) return outcome
  return { ...outcome, view: next }
}

async function leave(pin, session, lastStatus) {
  if (session.role === 'host') {
    // Same rule as the cloud rooms: never end a game that may be running.
    if (lastStatus === 'lobby' || lastStatus === 'finished') removeRoom(pin)
    return
  }
  update(pin, (r) => {
    if (r.status !== 'lobby' || !r.players.some((p) => p.id === session.playerId)) return r
    return { ...r, players: r.players.filter((p) => p.id !== session.playerId) }
  })
}

async function submitAnswer(pin, session, qi, choice) {
  update(pin, (r) => {
    if (r.status !== 'question' || r.questionIndex !== qi) return r
    if (r.answers?.[qi]?.[session.playerId]) return r
    const started = r.questionStartedAt || 0
    const timeMs = Date.now() - started
    if (!started || timeMs >= questionTimeLimit(r.quiz, qi) * 1000) return r
    return {
      ...r,
      answers: {
        ...r.answers,
        [qi]: { ...(r.answers?.[qi] || {}), [session.playerId]: { choice, timeMs } },
      },
    }
  })
}

async function setSound(pin, enabled) {
  update(pin, (r) => (r.soundEnabled === enabled ? r : { ...r, soundEnabled: enabled }))
}

async function setCodeOnly(pin, enabled) {
  update(pin, (r) => (r.codeOnly === enabled ? r : { ...r, codeOnly: enabled }))
}

function questionState(r, qi) {
  return {
    ...r,
    status: 'question',
    questionIndex: qi,
    questionStartedAt: Date.now(),
    answers: { ...r.answers, [qi]: {} },
  }
}

async function startQuestion(pin) {
  update(pin, (r) => (r.status === 'lobby' ? questionState(r, r.questionIndex) : r))
}

async function reveal(pin) {
  update(pin, (r) => {
    if (r.status !== 'question') return r
    const qi = r.questionIndex
    const correct = Number(r.quiz.questions[qi]?.correct)
    const points = roundPoints(r.quiz, qi, correct, r.answers?.[qi])
    const players = r.players.map((p) =>
      points[p.id] ? { ...p, score: (p.score || 0) + points[p.id] } : p,
    )
    return { ...r, status: 'reveal', players, scoredIndex: qi }
  })
}

async function showLeaderboard(pin) {
  update(pin, (r) => (r.status === 'reveal' ? { ...r, status: 'leaderboard' } : r))
}

async function nextQuestion(pin) {
  update(pin, (r) => {
    if (r.status !== 'leaderboard' && r.status !== 'reveal') return r
    const next = r.questionIndex + 1
    if (next >= r.quiz.questions.length) return { ...r, status: 'finished' }
    return questionState(r, next)
  })
}

export const localRooms = {
  peek: readRoom,
  subscribe,
  createRoom,
  join,
  leave,
  submitAnswer,
  setSound,
  setCodeOnly,
  startQuestion,
  reveal,
  ensureScored: async () => {},
  showLeaderboard,
  nextQuestion,
}
