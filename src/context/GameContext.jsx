import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { questionTimeLimit } from '../data/quizzes'
import { hasFirebase } from '../lib/firebase'
import { prefetchImages } from '../lib/questionImages'
import { findQuiz } from '../lib/quizStore'
import { rooms } from '../lib/roomStore'
import { serverNow, syncServerClock } from '../lib/serverClock'
import { useAuth } from './AuthContext'

const GameContext = createContext(null)
const SESSION_KEY = 'pirs-session'

function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null')
    if (!s || (s.role !== 'host' && s.role !== 'player')) return null
    if (!/^\d{6}$/.test(String(s.pin)) || !s.playerId) return null
    // Online, a player's answers are checked against the seat key; a seat without it is unusable.
    if (s.role === 'player' && hasFirebase && !/^[0-9a-f]{32}$/.test(s.seatKey || '')) return null
    return s
  } catch {
    return null
  }
}

function saveSession(session) {
  try {
    if (!session) localStorage.removeItem(SESSION_KEY)
    else localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    /* storage unavailable */
  }
}

const warn = (label) => (err) => console.warn(`[${label}]`, err?.message || err)

export function GameProvider({ children }) {
  const { user } = useAuth()
  const [session, setSession] = useState(loadSession)
  const [room, setRoom] = useState(() => (session ? rooms.peek(session.pin) : null))
  const sessionRef = useRef(session)
  const roomRef = useRef(room)
  const scoringRef = useRef('')

  useEffect(() => {
    sessionRef.current = session
    saveSession(session)
  }, [session])

  useEffect(() => {
    roomRef.current = room
  }, [room])

  const pin = session?.pin
  const role = session?.role
  const playerId = session?.playerId
  const seatKey = session?.seatKey

  useEffect(() => {
    if (!pin) return undefined
    return rooms.subscribe(
      pin,
      { role, playerId, seatKey },
      {
        onView: (view) => {
          if (view?.pin === pin) setRoom(view)
        },
        onMissing: () => {
          const last = roomRef.current
          // A finished game stays on screen after the host closes the room.
          if (last?.pin === pin && last.status === 'finished') return
          setSession((s) => (s?.pin === pin ? null : s))
          setRoom((r) => (r?.pin === pin ? null : r))
        },
      },
    )
  }, [pin, role, playerId, seatKey])

  // Phones adjust their clocks while asleep; re-measure when the page returns.
  useEffect(() => {
    if (!pin) return undefined
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncServerClock()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [pin])

  // The picture on screen and the next one are fetched ahead, so a question
  // with a picture does not start with an empty box.
  const questions = room?.quiz?.questions
  const imageAt = room?.status === 'lobby' ? 0 : (room?.questionIndex ?? 0)
  const imageNow = questions?.[imageAt]?.image
  const imageNext = questions?.[imageAt + 1]?.image
  useEffect(() => {
    prefetchImages([imageNow, imageNext])
  }, [imageNow, imageNext])

  // A host that reloads between showing an answer and saving its points
  // finishes the scoring here.
  useEffect(() => {
    if (role !== 'host' || !room) return
    if (room.status !== 'reveal' && room.status !== 'leaderboard' && room.status !== 'finished') return
    if ((room.scoredIndex ?? -1) >= room.questionIndex) return
    const tag = `${room.pin}:${room.questionIndex}`
    if (scoringRef.current === tag) return
    scoringRef.current = tag
    rooms.ensureScored(room.pin).catch(warn('score'))
  }, [role, room])

  const hostGame = useCallback(
    async (quizId, quizOverride = null) => {
      try {
        const quiz = quizOverride || (await findQuiz(quizId, user))
        if (!quiz) return null
        const { pin: newPin, view } = await rooms.createRoom({ quiz })
        setRoom(view)
        setSession({ role: 'host', pin: newPin, playerId: 'host', name: user?.displayName || 'Host' })
        return newPin
      } catch (err) {
        warn('host')(err)
        return null
      }
    },
    [user],
  )

  const joinGame = useCallback(async (rawPin, name) => {
    const clean = String(rawPin).trim()
    let res
    try {
      res = await rooms.join(clean, name)
    } catch (err) {
      warn('join')(err)
      return { ok: false, error: 'network' }
    }
    if (!res.ok) return res
    setRoom(res.view)
    setSession({
      role: 'player',
      pin: clean,
      playerId: res.playerId,
      name: res.name,
      seatKey: res.seatKey,
    })
    return { ok: true, pin: clean, rejoined: Boolean(res.rejoined) }
  }, [])

  /** Runs a host action; resolves to false when it failed. */
  const asHost = useCallback((action) => {
    const s = sessionRef.current
    if (s?.role !== 'host') return Promise.resolve(false)
    return action(s.pin).then(
      () => true,
      (err) => {
        warn('host')(err)
        return false
      },
    )
  }, [])

  const setSoundEnabled = useCallback(
    (enabled) => asHost((p) => rooms.setSound(p, Boolean(enabled))),
    [asHost],
  )
  const setCodeOnly = useCallback(
    (enabled) => asHost((p) => rooms.setCodeOnly(p, Boolean(enabled))),
    [asHost],
  )
  const startQuestion = useCallback(() => asHost(rooms.startQuestion), [asHost])
  const revealAnswers = useCallback(() => asHost(rooms.reveal), [asHost])
  const showLeaderboard = useCallback(() => asHost(rooms.showLeaderboard), [asHost])
  const nextQuestion = useCallback(() => asHost(rooms.nextQuestion), [asHost])

  const submitAnswer = useCallback((choice) => {
    const s = sessionRef.current
    const r = roomRef.current
    if (s?.role !== 'player' || !r || r.pin !== s.pin || r.status !== 'question') return
    const qi = r.questionIndex
    if (r.answers?.[qi]?.[s.playerId]) return
    const limitMs = questionTimeLimit(r.quiz, qi) * 1000
    if (!r.questionStartedAt || serverNow() - r.questionStartedAt >= limitMs) return
    rooms.submitAnswer(s.pin, s, qi, choice).catch(warn('answer'))
  }, [])

  const leaveGame = useCallback(() => {
    const s = sessionRef.current
    const r = roomRef.current
    if (s?.pin) {
      rooms.leave(s.pin, s, r?.pin === s.pin ? r.status : null).catch(warn('leave'))
    }
    setSession(null)
    setRoom(null)
  }, [])

  const me = useMemo(() => {
    if (!session || !room) return null
    if (session.role === 'host') {
      return { id: session.playerId, name: session.name || 'Host', score: 0, isHost: true }
    }
    return room.players.find((p) => p.id === session.playerId) || null
  }, [session, room])

  const myAnswer = useMemo(() => {
    if (!session || !room || session.role !== 'player') return null
    return room.answers?.[room.questionIndex]?.[session.playerId] ?? null
  }, [session, room])

  const answerCount = useMemo(() => {
    if (!room) return 0
    return Object.keys(room.answers?.[room.questionIndex] || {}).length
  }, [room])

  const value = useMemo(
    () => ({
      session,
      room,
      me,
      myAnswer,
      answerCount,
      hostGame,
      joinGame,
      setSoundEnabled,
      setCodeOnly,
      startQuestion,
      revealAnswers,
      showLeaderboard,
      nextQuestion,
      submitAnswer,
      leaveGame,
    }),
    [
      session,
      room,
      me,
      myAnswer,
      answerCount,
      hostGame,
      joinGame,
      setSoundEnabled,
      setCodeOnly,
      startQuestion,
      revealAnswers,
      showLeaderboard,
      nextQuestion,
      submitAnswer,
      leaveGame,
    ],
  )

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>
}

export function useGame() {
  const ctx = useContext(GameContext)
  if (!ctx) throw new Error('useGame must be used within GameProvider')
  return ctx
}
