import { questionTimeLimit } from '../data/quizzes'
import { getDb, getFirebase } from './firebase'
import { isClockSettled, noteServerTime, noteWrite, serverNow, syncServerClock } from './serverClock'
import {
  ROOM_TTL_MS,
  answerKey,
  cleanName,
  makePin,
  playerIdForName,
  publicQuiz,
  randomKey,
  roundPoints,
  withCorrect,
} from './roomModel'

/**
 * Firestore layout (enforced by firebase/firestore.rules):
 *
 *   rooms/{pin}                      written by the host's account only; the quiz without answers
 *   rooms/{pin}/secret/key           the correct answers, readable by the host only
 *   rooms/{pin}/players/{playerId}   one public seat per nickname
 *   rooms/{pin}/seatKeys/{playerId}  the seat's secret key, written with the seat; no player reads it
 *   rooms/{pin}/answers/{qi_key}     one answer per seat and question, named with the seat key,
 *                                    create-only, stamped with the server time
 *   rooms/{pin}/leaves/{key}         written by a player leaving the lobby, to prove the seat is theirs
 *   clocks/{clockId}                 round trips for estimating the server clock
 *
 * Players have no account. The device that takes a seat keeps its key, and the
 * rules check every answer against it, so nobody can answer for someone else.
 * Players never write the room document, so many answers arriving at once do
 * not contend, and nobody can change scores or read answers early.
 */

const STATUSES = new Set(['lobby', 'question', 'reveal', 'leaderboard', 'finished'])
const RETRY_MS = 3000
// Each delete below costs one rules lookup, and a batch may make 20.
const DELETE_BATCH = 19
const SEATS_STORE = 'pirs-seats'
const SEATS_KEPT = 20
const EXPIRED_ROOMS_PER_RUN = 10

/** Firestore without an account: everything a player does. */
async function connect() {
  const [db, f] = await Promise.all([getDb(), import('firebase/firestore')])
  return { db, f }
}

/** The host's signed-in account, which owns the room. */
async function hostAccount() {
  const [{ db, auth }, f] = await Promise.all([getFirebase(), import('firebase/firestore')])
  await auth.authStateReady()
  if (!auth.currentUser) throw new Error('not_signed_in')
  return { db, uid: auth.currentUser.uid, f }
}

/**
 * Seat keys this device holds. They outlive the game session, so the same name
 * on the same device can take its seat back after leaving a running game.
 */
function readSeats() {
  try {
    const seats = JSON.parse(localStorage.getItem(SEATS_STORE) || '[]')
    return Array.isArray(seats) ? seats : []
  } catch {
    return []
  }
}

function writeSeats(seats) {
  try {
    localStorage.setItem(SEATS_STORE, JSON.stringify(seats.slice(-SEATS_KEPT)))
  } catch {
    /* storage unavailable: the key lives only in the session */
  }
}

const otherSeat = (pin, playerId) => (s) => s?.pin !== pin || s?.playerId !== playerId

// A PIN can come back for a new room, so a key counts only for the room it was made in.
function recallSeatKey(pin, playerId, roomCreatedAt) {
  const seat = readSeats().find((s) => !otherSeat(pin, playerId)(s))
  return seat && seat.room === roomCreatedAt && /^[0-9a-f]{32}$/.test(seat.key) ? seat.key : null
}

function rememberSeatKey(pin, playerId, roomCreatedAt, seatKey) {
  const others = readSeats().filter(otherSeat(pin, playerId))
  writeSeats([...others, { pin, playerId, room: roomCreatedAt, key: seatKey }])
}

function forgetSeatKey(pin, playerId) {
  writeSeats(readSeats().filter(otherSeat(pin, playerId)))
}

const toMs = (ts) => (ts && typeof ts.toMillis === 'function' ? ts.toMillis() : null)

const expireAt = (f) => f.Timestamp.fromMillis(serverNow() + ROOM_TTL_MS)

/**
 * Seats, answers and leave notes expire with their room. Taken from the room
 * itself, they need no clock: a join or an answer never waits to measure one.
 */
function roomExpiry(f, room) {
  if (Number.isFinite(room?.expireAt)) return f.Timestamp.fromMillis(room.expireAt)
  if (Number.isFinite(room?.createdAt)) return f.Timestamp.fromMillis(room.createdAt + ROOM_TTL_MS)
  return expireAt(f)
}

/**
 * The latest state of each room this page follows, kept by its listener.
 * `confirmed` means it came from the server (with this page's own changes on
 * top), so the host may change the room from it without reading it again;
 * `pending` means some of those changes have not reached the server yet.
 */
const live = new Map()

const refs = {
  room: (f, db, pin) => f.doc(db, 'rooms', pin),
  secret: (f, db, pin) => f.doc(db, 'rooms', pin, 'secret', 'key'),
  players: (f, db, pin) => f.collection(db, 'rooms', pin, 'players'),
  player: (f, db, pin, id) => f.doc(db, 'rooms', pin, 'players', id),
  seatKeys: (f, db, pin) => f.collection(db, 'rooms', pin, 'seatKeys'),
  seatKey: (f, db, pin, id) => f.doc(db, 'rooms', pin, 'seatKeys', id),
  leaves: (f, db, pin) => f.collection(db, 'rooms', pin, 'leaves'),
  leave: (f, db, pin, seatKey) => f.doc(db, 'rooms', pin, 'leaves', seatKey),
  answers: (f, db, pin) => f.collection(db, 'rooms', pin, 'answers'),
  answer: (f, db, pin, qi, seatKey) => f.doc(db, 'rooms', pin, 'answers', `${qi}_${seatKey}`),
}

/** The stored room, or null for documents this version cannot use. */
function parseRoom(data) {
  if (!data || !STATUSES.has(data.status) || !data.hostUid || !Array.isArray(data.quiz?.questions)) {
    return null
  }
  const startedAt = toMs(data.questionStartedAt)
  const createdAt = toMs(data.createdAt)
  if (startedAt) noteServerTime(startedAt)
  if (createdAt) noteServerTime(createdAt)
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
    codeOnly: data.codeOnly === true,
    createdAt,
    expireAt: toMs(data.expireAt),
  }
}

function buildView(room, { players = [], answers = {}, key = null, pending = false, playersConfirmed = false }) {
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
    // A change of the host's own that the server has not confirmed yet.
    pending,
    // The seats come from the server, not from this device's cache: a seat
    // missing from them is gone.
    playersConfirmed,
  }
}

const keys = new Map()
const keyLoads = new Map()

/** The room's correct answers, for the host. */
function loadKey(pin) {
  if (keys.has(pin)) return Promise.resolve(keys.get(pin))
  if (keyLoads.has(pin)) return keyLoads.get(pin)
  const load = hostAccount()
    .then(({ db, f }) => f.getDoc(refs.secret(f, db, pin)))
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
  const state = {
    room: null,
    players: [],
    playersConfirmed: false,
    answers: {},
    key: keys.get(pin) || null,
    pending: false,
  }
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
        const answeredAt = toMs(a.answeredAt)
        if (answeredAt) noteServerTime(answeredAt)
        next[a.playerId] = {
          choice: a.choice,
          answeredAt,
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
          refs.answer(f, db, pin, wanted, session.seatKey),
          { includeMetadataChanges: true },
          (snap) => take(snap.exists() ? [snap] : []),
          onError('answer'),
        )
  }

  const start = () => {
    ;(isHost ? hostAccount() : connect())
      .then(({ db, uid, f }) => {
        if (!alive) return
        // The room shows at once; the clock is measured beside it, and timers
        // wait for it only before ending a question (see TimerRing).
        syncServerClock()
        stops.push(
          f.onSnapshot(
            refs.room(f, db, pin),
            // The host also hears when its own changes reach the server.
            { includeMetadataChanges: isHost },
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
              state.pending = snap.metadata.hasPendingWrites
              live.set(pin, {
                room,
                confirmed: !snap.metadata.fromCache,
                pending: snap.metadata.hasPendingWrites,
              })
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
            // Also told when the seats are first confirmed by the server.
            { includeMetadataChanges: true },
            (snap) => {
              // Final standings stay put while the host clears the room afterwards.
              if (state.room?.status === 'finished' && state.players.length) return
              state.playersConfirmed = !snap.metadata.fromCache
              state.players = snap.docs
                .filter((d) => typeof d.get('name') === 'string')
                .map((d) => {
                  const joinedAt = toMs(d.get('joinedAt'))
                  if (joinedAt) noteServerTime(joinedAt)
                  return { id: d.id, name: d.get('name'), joinedAt: joinedAt ?? Number.MAX_SAFE_INTEGER }
                })
                .sort((a, b) => a.joinedAt - b.joinedAt || a.id.localeCompare(b.id))
              emit()
            },
            onError('players'),
          ),
        )
      })
      .catch((err) => {
        console.warn('[room subscribe]', err.message)
        // A host who signed out no longer controls the room.
        if (err.message === 'not_signed_in') missing()
        else if (alive) retryId = window.setTimeout(start, RETRY_MS)
      })
  }

  start()

  return () => {
    alive = false
    clearTimeout(retryId)
    stops.forEach((stop) => stop())
    stopAnswers?.()
    live.delete(pin)
  }
}

/** Opens the connection and measures the clock ahead of a join or a new room. */
function prepare() {
  connect()
    .then(() => syncServerClock())
    .catch(() => {})
}

async function createRoom({ quiz }) {
  const { db, uid, f } = await hostAccount()
  // The room's expiry is set from the clock; one measurement (usually made
  // while the host picked the quiz) is enough, a newer one may follow later.
  if (!isClockSettled()) await syncServerClock()
  else syncServerClock()
  const shown = publicQuiz(quiz)
  const correct = answerKey(quiz)
  const soundEnabled = quiz.soundEnabled !== false
  const codeOnly = quiz.codeOnly === true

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
        codeOnly,
        createdAt: f.serverTimestamp(),
        expireAt: expires,
      })
      tx.set(refs.secret(f, db, pin), { correct, expireAt: expires })
      return true
    })
    if (!created) continue
    keys.set(pin, correct)
    clearExpiredRooms(f, db, uid, pin).catch((err) => console.warn('[expired rooms]', err.message))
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
        codeOnly,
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
  const { db, f } = await connect()
  // Measured beside the join: its first write also opens the channel the seat is written on.
  syncServerClock()
  const playerId = playerIdForName(name)
  const seatRef = refs.player(f, db, pin, playerId)
  // The room and the seat are read side by side: one round trip, not two.
  const [roomSnap, seat] = await Promise.all([f.getDoc(refs.room(f, db, pin)), f.getDoc(seatRef)])
  const room = roomSnap.exists() ? parseRoom(roomSnap.data()) : null
  if (!room) return { ok: false, error: 'not_found' }

  const joined = (seatName, seatKey, rejoined) => ({
    ok: true,
    playerId,
    name: seatName,
    seatKey,
    rejoined,
    view: buildView(room, { players: [{ id: playerId, name: seatName }] }),
  })

  // A seat belongs to the device that holds its key; the same name elsewhere is taken.
  if (seat.exists()) {
    const seatKey = recallSeatKey(pin, playerId, room.createdAt)
    return seatKey ? joined(seat.get('name'), seatKey, true) : { ok: false, error: 'taken' }
  }
  if (room.status !== 'lobby') return { ok: false, error: 'started' }

  const seatKey = randomKey()
  const expires = roomExpiry(f, room)
  // Kept before writing, so a page closed before the reply can still take the seat back.
  rememberSeatKey(pin, playerId, room.createdAt, seatKey)
  const batch = f.writeBatch(db)
  batch.set(seatRef, { name, joinedAt: f.serverTimestamp(), expireAt: expires })
  batch.set(refs.seatKey(f, db, pin, playerId), { key: seatKey, expireAt: expires })
  try {
    noteWrite()
    await batch.commit()
  } catch (err) {
    forgetSeatKey(pin, playerId)
    if (err.code !== 'permission-denied') throw err
    // Someone took the name a moment earlier, or the game just started.
    const again = await f.getDoc(seatRef).catch(() => null)
    return { ok: false, error: again?.exists() ? 'taken' : 'started' }
  }
  return joined(name, seatKey, false)
}

async function deleteInBatches(f, db, docRefs) {
  for (let i = 0; i < docRefs.length; i += DELETE_BATCH) {
    const batch = f.writeBatch(db)
    docRefs.slice(i, i + DELETE_BATCH).forEach((ref) => batch.delete(ref))
    await batch.commit()
  }
}

/** Deletes a room and everything under it. The room goes last: the rules read it for every other delete. */
async function deleteRoom(f, db, pin) {
  const parts = await Promise.all(
    [refs.answers, refs.players, refs.seatKeys, refs.leaves].map((ref) => f.getDocs(ref(f, db, pin))),
  )
  await deleteInBatches(f, db, [
    ...parts.flatMap((snap) => snap.docs.map((d) => d.ref)),
    refs.secret(f, db, pin),
  ])
  await f.deleteDoc(refs.room(f, db, pin))
}

/**
 * TTL policies need a billing account, so nothing removes a room its host left
 * open. Each host clears their own expired rooms when starting a new game; a
 * room expires a day after it was made, long after its game has ended.
 */
async function clearExpiredRooms(f, db, uid, keepPin) {
  const snap = await f.getDocs(f.query(f.collection(db, 'rooms'), f.where('hostUid', '==', uid)))
  const now = serverNow()
  const expired = snap.docs.filter(
    (d) => d.id !== keepPin && (toMs(d.get('expireAt')) ?? Number.POSITIVE_INFINITY) < now,
  )
  for (const room of expired.slice(0, EXPIRED_ROOMS_PER_RUN)) {
    await deleteRoom(f, db, room.id)
  }
}

/** Every room this account hosts, whatever its state: for deleting the account. */
async function deleteHostedRooms() {
  const { db, uid, f } = await hostAccount()
  const snap = await f.getDocs(f.query(f.collection(db, 'rooms'), f.where('hostUid', '==', uid)))
  for (const room of snap.docs) {
    await deleteRoom(f, db, room.id)
  }
  return snap.size
}

async function leave(pin, session, lastStatus) {
  if (session.role === 'player') {
    // After the game starts a seat stays, so scores and results stay whole.
    if (lastStatus !== 'lobby' || !session.seatKey) return
    const { db, f } = await connect()
    // The rules let a seat go only together with a leave note named after its key.
    const batch = f.writeBatch(db)
    batch.set(refs.leave(f, db, pin, session.seatKey), {
      playerId: session.playerId,
      expireAt: roomExpiry(f, live.get(pin)?.room),
    })
    batch.delete(refs.player(f, db, pin, session.playerId))
    batch.delete(refs.seatKey(f, db, pin, session.playerId))
    noteWrite()
    await batch.commit()
    forgetSeatKey(pin, session.playerId)
    return
  }
  // The host closes the room only before the game or after it. Leaving while
  // the room is still loading (state unknown) must not end a running game.
  if (lastStatus !== 'lobby' && lastStatus !== 'finished') return
  const { db, f } = await hostAccount()
  await deleteRoom(f, db, pin)
  keys.delete(pin)
}

async function submitAnswer(pin, session, qi, choice) {
  const { db, f } = await connect()
  noteWrite()
  await f.setDoc(refs.answer(f, db, pin, qi, session.seatKey), {
    qi,
    playerId: session.playerId,
    choice,
    answeredAt: f.serverTimestamp(),
    expireAt: roomExpiry(f, live.get(pin)?.room),
  })
}

/** Applies `change(room)` in a transaction, which reads the room on the server first. */
function hostTransaction(f, db, ref, change) {
  return f.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const room = snap.exists() ? parseRoom(snap.data()) : null
    if (!room) return null
    const patch = change(room, f)
    if (patch) tx.update(ref, patch)
    return room
  })
}

/**
 * Applies `change(room)` to the room; null means no change. The host's own
 * listener already holds the room as the server has it, so the change is
 * written straight away: the host's screen moves on at the tap and players
 * see it a round trip sooner than through a transaction. The returned promise
 * settles once the server has accepted it. Without that state (still loading,
 * or offline) a transaction reads the room first.
 */
async function hostUpdate(pin, change) {
  const { db, f } = await hostAccount()
  const ref = refs.room(f, db, pin)
  const known = live.get(pin)
  if (!known?.confirmed) return hostTransaction(f, db, ref, change)
  const patch = change(known.room, f)
  if (patch) await f.updateDoc(ref, patch)
  // Nothing to change because an earlier change already did it: wait until the
  // server has that one too, since what follows (scoring) reads the server.
  else if (known.pending) await f.waitForPendingWrites(db)
  return known.room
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
  const { db, f } = await hostAccount()
  await f.updateDoc(refs.room(f, db, pin), { soundEnabled: Boolean(enabled) })
}

/** Code only: the lobby shows the PIN without the join link and its QR code. */
async function setCodeOnly(pin, enabled) {
  const { db, f } = await hostAccount()
  await f.updateDoc(refs.room(f, db, pin), { codeOnly: Boolean(enabled) })
}

function startQuestion(pin) {
  return hostUpdate(pin, (r, f) => (r.status === 'lobby' ? questionPatch(f, r, r.questionIndex) : null))
}

/**
 * Scores the question on screen once, after answers are closed. Answer times
 * come from server timestamps, so a device clock cannot change the points.
 */
async function scoreRound(pin) {
  const { db, f } = await hostAccount()
  const answersOf = (qi) =>
    f.getDocsFromServer(f.query(refs.answers(f, db, pin), f.where('qi', '==', qi)))
  // The room, the key and the answers to the question on screen are read side by side.
  const expected = live.get(pin)?.room?.questionIndex
  const [snap, key, early] = await Promise.all([
    f.getDocFromServer(refs.room(f, db, pin)),
    loadKey(pin),
    Number.isInteger(expected) ? answersOf(expected) : null,
  ])
  const room = snap.exists() ? parseRoom(snap.data()) : null
  if (!room || room.status === 'lobby' || room.status === 'question') return
  const qi = room.questionIndex
  if (room.scoredIndex >= qi) return
  const answerSnap = early && expected === qi ? early : await answersOf(qi)
  const answers = {}
  answerSnap.forEach((d) => {
    const at = toMs(d.get('answeredAt'))
    answers[d.get('playerId')] = {
      choice: d.get('choice'),
      timeMs: at != null && room.questionStartedAt != null ? at - room.questionStartedAt : null,
    }
  })
  const points = roundPoints(room.quiz, qi, key[qi], answers)
  // Points add up, so they are always written in a transaction.
  await hostTransaction(f, db, refs.room(f, db, pin), (r) => {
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
  prepare,
  subscribe,
  createRoom,
  join,
  leave,
  submitAnswer,
  setSound,
  setCodeOnly,
  startQuestion,
  reveal,
  ensureScored,
  showLeaderboard,
  nextQuestion,
  deleteHostedRooms,
}
