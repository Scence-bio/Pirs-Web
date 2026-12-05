import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { questionTimeLimit } from '../data/quizzes'
import { prefetchQuizImages } from '../lib/questionImages'
import { findQuiz } from '../lib/quizStore'
import { rooms } from '../lib/roomStore'
import { isClockSettled, keepWritesOpen, serverNow, syncServerClock } from '../lib/serverClock'
import { loadSession, saveSession } from '../lib/session'
import { markSettled } from '../lib/settle'
import { useAuth } from './AuthContext'

const GameContext = createContext(null)

const warn = (label) => (err) => console.warn(`[${label}]`, err?.message || err)

export function GameProvider({ children }) {
  const { user } = useAuth()
  const [session, setSession] = useState(loadSession)
  const [room, setRoom] = useState(() => (session ? rooms.peek(session.pin) : null))
  const sessionRef = useRef(session)
  const savedRef = useRef(null)
  const roomRef = useRef(room)
  const scoringRef = useRef('')

  useEffect(() => {
    sessionRef.current = session
    saveSession(session, savedRef.current)
    if (session) savedRef.current = session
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
          markSettled()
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

  // Every picture still to come is fetched ahead, one by one from the one on
  // screen, while players wait in the lobby: no question starts with an empty
  // box. Once the first is in, the game has what it needs and extras
  // (webfonts, the offline copy) may use the line.
  const inRoom = Boolean(room)
  const imageList = room?.quiz?.questions?.map((q) => q.image || '').join(',') ?? ''
  const imageAt = room?.status === 'lobby' ? 0 : (room?.questionIndex ?? 0)
  useEffect(() => {
    if (!inRoom) return
    prefetchQuizImages(imageList.split(','), imageAt).finally(markSettled)
  }, [inRoom, imageList, imageAt])

  // A host that reloads between showing an answer and saving its points
  // finishes the scoring here. A change still on its way to the server is
  // left alone: scoring reads the server, which does not have it yet.
  useEffect(() => {
    if (role !== 'host' || !room || room.pending) return
    if (room.status !== 'reveal' && room.status !== 'leaderboard' && room.status !== 'finished') return
    if ((room.scoredIndex ?? -1) >= room.questionIndex) return
    const tag = `${room.pin}:${room.questionIndex}`
    if (scoringRef.current === tag) return
    scoringRef.current = tag
    rooms.ensureScored(room.pin).catch(warn('score'))
  }, [role, room])

  /**
   * While a player types the PIN or a host picks a quiz: opens the connection
   * and measures the clock, so joining or creating the room waits for neither.
   */
  const prepareGame = useCallback(() => {
    rooms.prepare?.()
  }, [])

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
      markSettled()
      return { ok: false, error: 'network' }
    }
    if (!res.ok) {
      // A join link that failed leaves a plain home page: nothing more to wait for.
      markSettled()
      return res
    }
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
    if (!r.questionStartedAt) return
    // Before the clock is measured, the server judges whether the answer came in time.
    if (isClockSettled() && serverNow() - r.questionStartedAt >= limitMs) return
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

  // While a player may still answer, the answer must not wait for the write channel to reopen.
  const awaitingAnswer = role === 'player' && room?.status === 'question' && !myAnswer
  const questionKey = room ? `${room.pin}:${room.questionIndex}` : ''
  const answersClose =
    awaitingAnswer && room.questionStartedAt
      ? room.questionStartedAt + questionTimeLimit(room.quiz, room.questionIndex) * 1000
      : undefined
  useEffect(() => {
    if (!awaitingAnswer) return undefined
    return keepWritesOpen(answersClose)
  }, [awaitingAnswer, questionKey, answersClose])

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
      prepareGame,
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
      prepareGame,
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
