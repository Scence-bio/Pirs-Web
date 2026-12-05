import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useLocale } from '../i18n/LocaleContext'
import { useGame } from '../context/GameContext'
import { questionTimeLimit } from '../data/quizzes'
import { localize, textDir, toEasternDigits } from '../utils/format'
import { playNow, playQuestionStart, readyAudio, unlockAudio } from '../lib/sound'
import { REVEAL_DELAY_MS } from '../lib/roomModel'
import AnswerGrid from '../components/AnswerGrid'
import QuestionImage from '../components/QuestionImage'
import GameLoading from '../components/GameLoading'
import TimerRing from '../components/TimerRing'
import Leaderboard from '../components/Leaderboard'
import UserText from '../components/UserText'

export default function HostPage() {
  const { t, locale } = useLocale()
  const {
    session,
    room,
    answerCount,
    revealAnswers,
    showLeaderboard,
    nextQuestion,
    setSoundEnabled,
  } = useGame()
  const navigate = useNavigate()
  const lastStartRef = useRef(null)
  const revealTimerRef = useRef(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!room) return
    if (room.status === 'lobby') navigate('/lobby', { replace: true })
    if (room.status === 'finished') navigate('/results', { replace: true })
  }, [room, navigate])

  // After a reload, or when sound is turned on: ready before the next question needs it.
  const wantsSound = Boolean(room) && room.soundEnabled !== false
  useEffect(() => (wantsSound ? readyAudio() : undefined), [wantsSound])

  // Once per question, the moment the host starts it (before the server has stamped its start).
  useEffect(() => {
    if (!room || room.status !== 'question') return
    const tag = `${room.pin}:${room.questionIndex}`
    if (lastStartRef.current === tag) return
    lastStartRef.current = tag
    if (room.soundEnabled !== false) {
      playNow(playQuestionStart)
    }
  }, [room?.status, room?.pin, room?.questionIndex, room?.soundEnabled])

  // A pending auto-reveal belongs to one question only.
  useEffect(
    () => () => clearTimeout(revealTimerRef.current),
    [room?.questionIndex, room?.questionStartedAt],
  )

  const onExpire = useCallback(() => {
    // Answers tapped just before the end are still travelling; reveal a moment
    // later. Revealing is a no-op if the host already did it.
    clearTimeout(revealTimerRef.current)
    revealTimerRef.current = window.setTimeout(() => {
      setBusy(true)
      Promise.resolve(revealAnswers()).finally(() => setBusy(false))
    }, REVEAL_DELAY_MS)
  }, [revealAnswers])

  if (!session || session.role !== 'host') return <Navigate to="/" replace />
  if (!room) return <GameLoading />

  const q = room.quiz.questions[room.questionIndex]
  const options = localize(q.options, locale)
  const text = localize(q.text, locale)
  const qTime = questionTimeLimit(room.quiz, q)
  const total = room.quiz.questions.length
  const qi = room.questionIndex
  const isLast = qi >= total - 1
  const soundOn = room.soundEnabled !== false

  return (
    <div className="host-screen">
      <header className="game-bar">
        <span className="pin-mini">
          {t.gamePin} {toEasternDigits(room.pin, locale)}
        </span>
        <span>
          {t.questionOf} {toEasternDigits(qi + 1, locale)} {t.of}{' '}
          {toEasternDigits(total, locale)}
        </span>
        <span>
          {toEasternDigits(answerCount, locale)}/{toEasternDigits(room.players.length, locale)}{' '}
          {t.answered}
        </span>
        <button
          type="button"
          className={`sound-chip compact ${soundOn ? 'on' : 'off'}`}
          onClick={() => {
            unlockAudio()
            setSoundEnabled(!soundOn)
          }}
          aria-pressed={soundOn}
          title={soundOn ? t.soundOn : t.soundOff}
          aria-label={soundOn ? t.soundOn : t.soundOff}
        >
          <span className="sound-glyph" aria-hidden="true">
            {soundOn ? '♪' : '✕'}
          </span>
        </button>
      </header>

      {(room.status === 'question' || room.status === 'reveal') && (
        <div className={`question-stage${q.image ? ' has-image' : ''}`}>
          {room.status === 'question' && (
            <TimerRing
              startedAt={room.questionStartedAt}
              timeLimit={qTime}
              onExpire={onExpire}
              sound={soundOn}
            />
          )}
          <h1 className="question-text">
            <UserText text={text} />
          </h1>
          <QuestionImage image={q.image} />
          <AnswerGrid
            options={options}
            correct={q.correct}
            reveal={room.status === 'reveal'}
            disabled
            big
            dir={textDir(text)}
          />
          <div className="host-actions">
            {room.status === 'question' && (
              <button
                type="button"
                className="btn btn-host"
                disabled={busy}
                onClick={() => {
                  setBusy(true)
                  Promise.resolve(revealAnswers()).finally(() => setBusy(false))
                }}
              >
                {t.reveal}
              </button>
            )}
            {room.status === 'reveal' && (
              <button
                type="button"
                className="btn btn-join"
                disabled={busy}
                onClick={() => {
                  setBusy(true)
                  Promise.resolve(showLeaderboard()).finally(() => setBusy(false))
                }}
              >
                {t.leaderboard}
              </button>
            )}
          </div>
        </div>
      )}

      {room.status === 'leaderboard' && (
        <div className="question-stage">
          <Leaderboard players={room.players} title={t.leaderboard} />
          <div className="host-actions">
            <button
              type="button"
              className="btn btn-host"
              disabled={busy}
              onClick={() => {
                if (soundOn) unlockAudio()
                setBusy(true)
                Promise.resolve(nextQuestion())
                  .then((ok) => {
                    if (ok && isLast) navigate('/results')
                  })
                  .finally(() => setBusy(false))
              }}
            >
              {isLast ? t.finish : t.next}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
