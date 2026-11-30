import { questionTimeLimit } from '../data/quizzes'
import { getGameFirebase } from './firebase'
import { noteServerTime, serverNow, syncServerClock } from './serverClock'
import {
  ROOM_TTL_MS,
  answerKey,
  cleanName,
  makePin,
  playerIdForName,
  publicQuiz,
  roundPoints,
  withCorrect,
} from './roomModel'

/**
 * Firestore layout (enforced by firebase/firestore.rules):
 *
 *   rooms/{pin}                    written by the host only; the quiz without answers
 *   rooms/{pin}/secret/key         the correct answers, readable by the host only
 *   rooms/{pin}/players/{playerId} one seat per nickname, owned by the player's uid
 *   rooms/{pin}/answers/{qi_id}    one answer per player and question, create-only,
 *                                  stamped with the server time
 *   clocks/{uid}                   round trips for estimating the server clock
 *
 * Players never write the room document, so many answers arriving at once do
 * not contend, and nobody can change scores or read answers early.
 */

const STATUSES = new Set(['lobby', 'question', 'reveal', 'leaderboard', 'finished'])
const RETRY_MS = 3000
// Each delete below costs one rules lookup, and a batch may make 20.
const DELETE_BATCH = 19

async function game() {
  const [{ db, auth }, f] = await Promise.all([getGameFirebase(), import('firebase/firestore')])
  if (!auth.currentUser) throw new Error('not_signed_in')
  return { db, uid: auth.currentUser.uid, f }
}

const toMs = (ts) => (ts && typeof ts.toMillis === 'function' ? ts.toMillis() : null)

const expireAt = (f) => f.Timestamp.fromMillis(serverNow() + ROOM_TTL_MS)

const refs = {
  room: (f, db, pin) => f.doc(db, 'rooms', pin),
  key: (f, db, pin) => f.doc(db, 'rooms', pin, 'secret', 'key'),
  players: (f, db, pin) => f.collection(db, 'rooms', pin, 'players'),
  player: (f, db, pin, id) => f.doc(db, 'rooms', pin, 'players', id),
  answers: (f, db, pin) => f.collection(db, 'rooms', pin, 'answers'),
  answer: (f, db, pin, qi, playerId) => f.doc(db, 'rooms', pin, 'answers', `${qi}_${playerId}`),
}

/** The stored room, or null for documents this version cannot use. */
function parseRoom(data) {
  if (!data || !STATUSES.has(data.status) || !data.hostUid || !Array.isArray(data.quiz?.questions)) {
    return null
  }
  const startedAt = toMs(data.questionStartedAt)
  if (startedAt) noteServerTime(startedAt)
  return {
    pin: data.pin,
    hostUid: data.hostUid,
    quizId: data.quizId,
    quiz: data.quiz,
    status: data.status,
    questionIndex: Number.isInteger(data.questionIndex) ? data.questionIndex : 0,
    questionStartedAt: startedAt,
    revealed: data.revealed || {},
    scores: data.scores || {},
    scoredIndex: Number.isInteger(data.scoredIndex) ? data.scoredIndex : -1,
    soundEnabled: data.soundEnabled !== false,
  }
}

function buildView(room, { players = [], answers = {}, key = null }) {
  const startedAt = room.questionStartedAt
  const round = {}
  for (const [playerId, a] of Object.entries(answers)) {
    round[playerId] = {
      choice: a.choice,
      timeMs: a.answeredAt != null && startedAt != null ? a.answeredAt - startedAt : null,
      // Sent but not yet accepted by the server; it can still be refused as late.
      pending: Boolean(a.pending),
    }
  }
  return {
    ...room,
    quiz: withCorrect(room.quiz, key || room.revealed),
    players: players.map((p) => ({ id: p.id, name: p.name, score: room.scores[p.id] || 0 })),
    answers: { [room.questionIndex]: round },
  }
}

const keys = new Map()
const keyLoads = new Map()

function loadKey(pin) {
  if (keys.has(pin)) return Promise.resolve(keys.get(pin))
  if (keyLoads.has(pin)) return keyLoads.get(pin)
  const load = game()
    .then(({ db, f }) => f.getDoc(refs.key(f, db, pin)))
    .then((snap) => {
      const correct = snap.exists() ? snap.get('correct') : null
      if (!Array.isArray(correct)) throw new Error('answer_key_missing')
      keys.set(pin, correct)
      return correct
    })
    .finally(() => keyLoads.delete(pin))
  keyLoads.set(pin, load)
  return load
}

function subscribe(pin, session, { onView, onMissing }) {
  const isHost = session.role === 'host'
  const state = { room: null, players: [], answers: {}, key: keys.get(pin) || null }
  const stops = []
  let stopAnswers = null
  let answersFor = null
  let alive = true
  let closed = false
  let retryId = 0

  const emit = () => {
    if (alive && !closed && state.room) onView(buildView(state.room, state))
  }

  // Once a room is gone this subscription is over, even if the PIN is reused later.
  const missing = () => {
    if (!alive || closed) return
    closed = true
    onMissing()
  }

  const onError = (label) => (err) => {
    console.warn(`[${label}]`, err.message)
    if (err.code === 'permission-denied') missing()
  }

  const watchAnswers = (f, db, room) => {
    const wanted = room.status === 'lobby' || room.status === 'finished' ? null : room.questionIndex
    if (wanted === answersFor) return
    stopAnswers?.()
    stopAnswers = null
    answersFor = wanted
    state.answers = {}
    if (wanted === null) return
    const take = (docs) => {
      const next = {}
      for (const d of docs) {
        const a = d.data()
        next[a.playerId] = {
          choice: a.choice,
          answeredAt: toMs(a.answeredAt),
          pending: d.metadata.hasPendingWrites,
        }
      }
      state.answers = next
      emit()
    }
    // The host sees every answer to the running question; a player only their own.
    stopAnswers = isHost
      ? f.onSnapshot(
          f.query(refs.answers(f, db, pin), f.where('qi', '==', wanted)),
          (snap) => take(snap.docs),
          onError('answers'),
        )
      : f.onSnapshot(
          refs.answer(f, db, pin, wanted, session.playerId),
          { includeMetadataChanges: true },
          (snap) => take(snap.exists() ? [snap] : []),
          onError('answer'),
        )
  }

  const start = () => {
    game()
      .then(async ({ db, uid, f }) => {
        if (!alive) return
        // Timers need the clock offset before the first view: on a fresh page
        // a phone that runs ahead would otherwise see the question as over.
        await syncServerClock()
        if (!alive) return
        stops.push(
          f.onSnapshot(
            refs.room(f, db, pin),
            (snap) => {
              if (!snap.exists()) {
                if (!snap.metadata.fromCache) missing()
                return
              }
              const room = parseRoom(snap.data())
              if (!room || (isHost && room.hostUid !== uid)) {
                missing()
                return
              }
              state.room = room
              if (isHost && !state.key) {
                loadKey(pin)
                  .then((key) => {
                    state.key = key
                    emit()
                  })
                  .catch((err) => console.warn('[answer key]', err.message))
              }
              watchAnswers(f, db, room)
              emit()
            },
            onError('room'),
          ),
        )
        stops.push(
          f.onSnapshot(
            refs.players(f, db, pin),
            (snap) => {
              // Final standings stay put while the host clears the room afterwards.
              if (state.room?.status === 'finished' && state.players.length) return
              state.players = snap.docs
                .filter((d) => typeof d.get('name') === 'string')
                .map((d) => ({
                  id: d.id,
                  name: d.get('name'),
                  joinedAt: toMs(d.get('joinedAt')) ?? Number.MAX_SAFE_INTEGER,
                }))
                .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))
              emit()
            },
            onError('players'),
          ),
        )
      })
      .catch((err) => {
        console.warn('[room subscribe]', err.message)
        if (alive) retryId = window.setTimeout(start, RETRY_MS)
      })
  }

  start()

  return () => {
    alive = false
    clearTimeout(retryId)
    stops.forEach((stop) => stop())
    stopAnswers?.()
  }
}

async function createRoom({ quiz }) {
  const { db, uid, f } = await game()
  await syncServerClock()
  const shown = publicQuiz(quiz)
  const correct = answerKey(quiz)
  const soundEnabled = quiz.soundEnabled !== false

  for (let attempt = 0; attempt < 8; attempt++) {
    const pin = makePin()
    const roomRef = refs.room(f, db, pin)
    const created = await f.runTransaction(db, async (tx) => {
      if ((await tx.get(roomRef)).exists()) return false
      const expires = expireAt(f)
      tx.set(roomRef, {
        pin,
        hostUid: uid,
        quizId: shown.id,
        quiz: shown,
        status: 'lobby',
        questionIndex: 0,
        questionStartedAt: null,
        questionTimeMs: 0,
        revealed: {},
        scores: {},
        scoredIndex: -1,
        soundEnabled,
        createdAt: f.serverTimestamp(),
        expireAt: expires,
      })
      tx.set(refs.key(f, db, pin), { correct, expireAt: expires })
      return true
    })
    if (!created) continue
    keys.set(pin, correct)
    const view = buildView(
      {
        pin,
        hostUid: uid,
        quizId: shown.id,
        quiz: shown,
        status: 'lobby',
        questionIndex: 0,
        questionStartedAt: null,
        revealed: {},
        scores: {},
        scoredIndex: -1,
        soundEnabled,
      },
      { key: correct },
    )
    return { pin, view }
  }
  throw new Error('pin_unavailable')
}

async function join(pin, rawName) {
  const name = cleanName(rawName)
  if (!name) return { ok: false, error: 'name' }
  const { db, uid, f } = await game()
  const [roomSnap] = await Promise.all([f.getDoc(refs.room(f, db, pin)), syncServerClock()])
  const room = roomSnap.exists() ? parseRoom(roomSnap.data()) : null
  if (!room) return { ok: false, error: 'not_found' }

  const playerId = playerIdForName(name)
  const seatRef = refs.player(f, db, pin, playerId)
  const joined = (seatName, rejoined) => ({
    ok: true,
    playerId,
    name: seatName,
    rejoined,
    view: buildView(room, { players: [{ id: playerId, name: seatName }] }),
  })

  // A seat belongs to the device that took it; the same name elsewhere is taken.
  const seat = await f.getDoc(seatRef)
  if (seat.exists()) {
    return seat.get('uid') === uid ? joined(seat.get('name'), true) : { ok: false, error: 'taken' }
  }
  if (room.status !== 'lobby') return { ok: false, error: 'started' }

  try {
    await f.setDoc(seatRef, {
      uid,
      name,
      joinedAt: f.serverTimestamp(),
      expireAt: expireAt(f),
    })
  } catch (err) {
    if (err.code !== 'permission-denied') throw err
    // Someone took the name a moment earlier, or the game just started.
    const again = await f.getDoc(seatRef).catch(() => null)
    if (again?.exists()) {
      return again.get('uid') === uid ? joined(again.get('name'), true) : { ok: false, error: 'taken' }
    }
    return { ok: false, error: 'started' }
  }
  return joined(name, false)
}

async function deleteInBatches(f, db, docRefs) {
  for (let i = 0; i < docRefs.length; i += DELETE_BATCH) {
    const batch = f.writeBatch(db)
    docRefs.slice(i, i + DELETE_BATCH).forEach((ref) => batch.delete(ref))
    await batch.commit()
  }
}

async function leave(pin, session, lastStatus) {
  if (session.role === 'player') {
    // After the game starts a seat stays, so scores and results stay whole.
    if (lastStatus !== 'lobby') return
    const { db, f } = await game()
    await f.deleteDoc(refs.player(f, db, pin, session.playerId))
    return
  }
  // The host closes the room only before the game or after it. Leaving while
  // the room is still loading (state unknown) must not end a running game.
  if (lastStatus !== 'lobby' && lastStatus !== 'finished') return
  const { db, f } = await game()
  const [answers, players] = await Promise.all([
    f.getDocs(refs.answers(f, db, pin)),
    f.getDocs(refs.players(f, db, pin)),
  ])
  await deleteInBatches(f, db, [
    ...answers.docs.map((d) => d.ref),
    ...players.docs.map((d) => d.ref),
    refs.key(f, db, pin),
  ])
  await f.deleteDoc(refs.room(f, db, pin))
  keys.delete(pin)
}

async function submitAnswer(pin, session, qi, choice) {
  const { db, uid, f } = await game()
  await f.setDoc(refs.answer(f, db, pin, qi, session.playerId), {
    qi,
    playerId: session.playerId,
    uid,
    choice,
    answeredAt: f.serverTimestamp(),
    expireAt: expireAt(f),
  })
}

/** Apply `change(room)` to the room in a transaction; null means no change. */
async function hostUpdate(pin, change) {
  const { db, f } = await game()
  const ref = refs.room(f, db, pin)
  return f.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const room = snap.exists() ? parseRoom(snap.data()) : null
    if (!room) return null
    const patch = change(room, f)
    if (patch) tx.update(ref, patch)
    return room
  })
}

function questionPatch(f, room, qi) {
  return {
    status: 'question',
    questionIndex: qi,
    questionStartedAt: f.serverTimestamp(),
    questionTimeMs: questionTimeLimit(room.quiz, qi) * 1000,
  }
}

async function setSound(pin, enabled) {
  const { db, f } = await game()
  await f.updateDoc(refs.room(f, db, pin), { soundEnabled: Boolean(enabled) })
}

function startQuestion(pin) {
  return hostUpdate(pin, (r, f) => (r.status === 'lobby' ? questionPatch(f, r, r.questionIndex) : null))
}

/**
 * Scores the question on screen once, after answers are closed. Answer times
 * come from server timestamps, so a device clock cannot change the points.
 */
async function scoreRound(pin) {
  const { db, f } = await game()
  const snap = await f.getDocFromServer(refs.room(f, db, pin))
  const room = snap.exists() ? parseRoom(snap.data()) : null
  if (!room || room.status === 'lobby' || room.status === 'question') return
  const qi = room.questionIndex
  if (room.scoredIndex >= qi) return
  const key = await loadKey(pin)
  const answerSnap = await f.getDocsFromServer(
    f.query(refs.answers(f, db, pin), f.where('qi', '==', qi)),
  )
  const answers = {}
  answerSnap.forEach((d) => {
    const at = toMs(d.get('answeredAt'))
    answers[d.get('playerId')] = {
      choice: d.get('choice'),
      timeMs: at != null && room.questionStartedAt != null ? at - room.questionStartedAt : null,
    }
  })
  const points = roundPoints(room.quiz, qi, key[qi], answers)
  await hostUpdate(pin, (r) => {
    if (r.questionIndex !== qi || r.scoredIndex >= qi) return null
    const scores = { ...r.scores }
    for (const [playerId, pts] of Object.entries(points)) {
      scores[playerId] = (scores[playerId] || 0) + pts
    }
    return { scores, scoredIndex: qi }
  })
}

const scoring = new Map()

function ensureScored(pin) {
  if (scoring.has(pin)) return scoring.get(pin)
  const run = scoreRound(pin).finally(() => scoring.delete(pin))
  scoring.set(pin, run)
  return run
}

async function reveal(pin) {
  const key = await loadKey(pin)
  // Showing the answer also closes the question: the rules refuse new answers.
  await hostUpdate(pin, (r) =>
    r.status === 'question'
      ? { status: 'reveal', [`revealed.${r.questionIndex}`]: key[r.questionIndex] }
      : null,
  )
  await ensureScored(pin)
}

async function showLeaderboard(pin) {
  await ensureScored(pin)
  await hostUpdate(pin, (r) => (r.status === 'reveal' ? { status: 'leaderboard' } : null))
}

async function nextQuestion(pin) {
  await ensureScored(pin)
  await hostUpdate(pin, (r, f) => {
    if (r.status !== 'leaderboard' && r.status !== 'reveal') return null
    const next = r.questionIndex + 1
    if (next >= r.quiz.questions.length) return { status: 'finished' }
    return questionPatch(f, r, next)
  })
}

export const cloudRooms = {
  peek: () => null,
  subscribe,
  createRoom,
  join,
  leave,
  submitAnswer,
  setSound,
  startQuestion,
  reveal,
  ensureScored,
  showLeaderboard,
  nextQuestion,
}
