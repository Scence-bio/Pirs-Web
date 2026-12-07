import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { questionTimeLimit } from '../data/quizzes'
import { prefetchQuizImages } from '../lib/questionImages'
import { findQuiz } from '../lib/quizStore'
import { rooms } from '../lib/roomStore'
import { isClockSettled, keepWritesOpen, serverNow, syncServerClock } from '../lib/serverClock'
import { loadSession, loadSharedSession, saveSession, SESSION_KEY } from '../lib/session'
import { markSettled } from '../lib/settle'
import { useAuth } from './AuthContext'

const GameContext = createContext(null)

const warn = (label) => (err) => console.warn(`[${label}]`, err?.message || err)

const sameSeat = (a, b) => a.pin === b.pin && a.playerId === b.playerId && a.seatKey === b.seatKey

export function GameProvider({ children }) {
  const { user } = useAuth()
  const [session, setSession] = useState(loadSession)
  const [room, setRoom] = useState(() => (session ? rooms.peek(session.pin) : null))
  const sessionRef = useRef(session)
  const savedRef = useRef(null)
  const roomRef = useRef(room)
  const scoringRef = useRef('')
  // `${pin}:${questionIndex}` of an answer the server refused.
  const [answerError, setAnswerError] = useState(null)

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

  /**
   * A phone opens a new tab for every join link or QR code, and the tabs share
   * one seat. When another tab leaves and joins again (a new seat key, another
   * name, another game), the answers of this tab would be refused. A player tab
   * therefore follows the game last joined on this device. Returns the session
   * it switched to, or null.
   */
  const followDevice = useCallback(() => {
    const own = sessionRef.current
    if (own?.role !== 'player') return null
    const shared = loadSharedSession()
    if (shared?.role !== 'player' || sameSeat(shared, own)) return null
    sessionRef.current = shared
    setSession(shared)
    if (shared.pin !== own.pin) {
      const next = rooms.peek(shared.pin) ?? null
      roomRef.current = next
      setRoom(next)
    }
    return shared
  }, [])

  // Another tab changed the device's game, or this tab returns from the background
  // (a suspended tab hears no storage events).
  useEffect(() => {
    if (role !== 'player') return undefined
    const onStorage = (e) => {
      if (e.key === null || e.key === SESSION_KEY) followDevice()
    }
    const onShow = () => {
      if (document.visibilityState === 'visible') followDevice()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('pageshow', onShow)
    document.addEventListener('visibilitychange', onShow)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pageshow', onShow)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [role, followDevice])

  // A seat goes only from the lobby, when its player leaves. If that was another
  // tab and this device joined nothing since, this tab is out of the game too;
  // the device's shared copy stays for whichever tab holds it.
  useEffect(() => {
    if (role !== 'player' || !room || room.pin !== pin || room.status !== 'lobby') return
    if (!room.playersConfirmed || room.players.some((p) => p.id === playerId)) return
    if (followDevice()) return
    // Still the device's own seat: the server has not sent it to this tab yet.
    const shared = loadSharedSession()
    if (shared && sessionRef.current && sameSeat(shared, sessionRef.current)) return
    savedRef.current = null
    setSession(null)
    setRoom(null)
  }, [role, pin, playerId, room, followDevice])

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

  const submitAnswer = useCallback(
    (choice) => {
      // Another tab may have taken the seat again since this one joined.
      followDevice()
      const s = sessionRef.current
      const r = roomRef.current
      if (s?.role !== 'player' || !r || r.pin !== s.pin || r.status !== 'question') return
      const qi = r.questionIndex
      if (r.answers?.[qi]?.[s.playerId]) return
      const limitMs = questionTimeLimit(r.quiz, qi) * 1000
      if (!r.questionStartedAt) return
      // Before the clock is measured, the server judges whether the answer came in time.
      if (isClockSettled() && serverNow() - r.questionStartedAt >= limitMs) return
      const tag = `${s.pin}:${qi}`
      setAnswerError(null)
      // A refused answer comes back to the player instead of vanishing: the
      // question would otherwise just show again, with nothing said.
      const refused = (err) => {
        warn('answer')(err)
        setAnswerError(tag)
      }
      rooms.submitAnswer(s.pin, s, qi, choice).catch((err) => {
        const moved = err?.code === 'permission-denied' ? followDevice() : null
        if (moved && moved.pin === s.pin && moved.playerId === s.playerId) {
          rooms.submitAnswer(moved.pin, moved, qi, choice).catch(refused)
        } else {
          refused(err)
        }
      })
    },
    [followDevice],
  )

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
      answerError,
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
      answerError,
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
