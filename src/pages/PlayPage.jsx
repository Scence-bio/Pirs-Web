import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useLocale } from '../i18n/LocaleContext'
import { useGame } from '../context/GameContext'
import { questionTimeLimit } from '../data/quizzes'
import { localize, textDir, toEasternDigits } from '../utils/format'
import { playCorrect, playNow, playQuestionStart, playWrong, readyAudio, unlockAudio } from '../lib/sound'
import AnswerGrid from '../components/AnswerGrid'
import QuestionImage from '../components/QuestionImage'
import GameLoading from '../components/GameLoading'
import TimerRing from '../components/TimerRing'
import Leaderboard from '../components/Leaderboard'
import UserText from '../components/UserText'

export default function PlayPage() {
  const { t, locale } = useLocale()
  const { session, room, me, myAnswer, answerError, submitAnswer } = useGame()
  const navigate = useNavigate()
  const [feedback, setFeedback] = useState(null)
  const [timeUp, setTimeUp] = useState(false)
  const lastStartRef = useRef(null)
  const feedbackSoundRef = useRef(null)

  useEffect(() => {
    if (!room) return
    if (room.status === 'lobby') navigate('/lobby', { replace: true })
    if (room.status === 'finished') navigate('/results', { replace: true })
  }, [room, navigate])

  // Reset per question only (not when status flips to reveal)
  useEffect(() => {
    setFeedback(null)
    setTimeUp(false)
    feedbackSoundRef.current = null
  }, [room?.questionIndex, room?.questionStartedAt])

  // After a reload, or when sound is turned on: ready before the next answer needs it.
  const wantsSound = Boolean(room) && room.soundEnabled !== false
  useEffect(() => (wantsSound ? readyAudio() : undefined), [wantsSound])

  // If host already moved on, lock answers even before local timer fires
  useEffect(() => {
    if (!room) return
    if (room.status === 'reveal' || room.status === 'leaderboard' || room.status === 'finished') {
      setTimeUp(true)
    }
  }, [room?.status])

  // The timer locks the answers when time runs out (it keeps running in a
  // background tab); the server refuses anything later in any case.

  // Once per question, the moment it appears.
  useEffect(() => {
    if (!room || room.status !== 'question') return
    const tag = `${room.pin}:${room.questionIndex}`
    if (lastStartRef.current === tag) return
    lastStartRef.current = tag
    if (room.soundEnabled !== false) {
      playNow(playQuestionStart)
    }
  }, [room?.status, room?.pin, room?.questionIndex, room?.soundEnabled])

  useEffect(() => {
    if (room?.status !== 'reveal') return
    if (!myAnswer) {
      setFeedback('timesUp')
      return
    }
    // An answer still on its way may yet be refused as late; wait for the server.
    if (myAnswer.pending) {
      setFeedback('pending')
      return
    }
    const q = room.quiz.questions[room.questionIndex]
    const kind = myAnswer.choice === q.correct ? 'correct' : 'wrong'
    setFeedback(kind)
    if (room.soundEnabled !== false && feedbackSoundRef.current !== room.questionIndex) {
      feedbackSoundRef.current = room.questionIndex
      if (kind === 'correct') playCorrect()
      else playWrong()
    }
  }, [room?.status, room?.questionIndex, room?.soundEnabled, room?.quiz, myAnswer])

  if (!session || session.role !== 'player') return <Navigate to="/" replace />
  if (!room) return <GameLoading />

  const q = room.quiz.questions[room.questionIndex]
  const options = localize(q.options, locale)
  const text = localize(q.text, locale)
  const qTime = questionTimeLimit(room.quiz, q)
  const soundOn = room.soundEnabled !== false
  const canAnswer = room.status === 'question' && !myAnswer && !timeUp
  // The server refused the last answer to this question: it may be given again.
  const refused = answerError === `${room.pin}:${room.questionIndex}`

  return (
    <div className="play-screen">
      <header className="game-bar">
        <span>
          <UserText text={me?.name} />
        </span>
        <span>
          {t.questionOf} {toEasternDigits(room.questionIndex + 1, locale)}
        </span>
        <span>
          {toEasternDigits(me?.score ?? 0, locale)} {t.points}
        </span>
      </header>

      {canAnswer && (
        <div className={`question-stage player-stage${q.image ? ' has-image' : ''}`}>
          <TimerRing
            startedAt={room.questionStartedAt}
            timeLimit={qTime}
            sound={soundOn}
            onExpire={() => setTimeUp(true)}
          />
          {refused ? (
            <p className="form-error" role="alert">
              {t.answerFailed}
            </p>
          ) : (
            <p className="pick-hint">{t.pickAnswer}</p>
          )}
          <h2 className="question-text sm">
            <UserText text={text} />
          </h2>
          <QuestionImage image={q.image} />
          <AnswerGrid
            options={options}
            selected={null}
            dir={textDir(text)}
            onSelect={(i) => {
              if (timeUp) return
              submitAnswer(i)
              if (soundOn) unlockAudio()
            }}
          />
        </div>
      )}

      {room.status === 'question' && (myAnswer || timeUp) && (
        <div className="wait-stage">
          <div className="wait-blob" />
          <p>{timeUp && !myAnswer ? t.timesUp : t.waitingReveal}</p>
        </div>
      )}

      {room.status === 'reveal' && (
        <div className={`reveal-stage ${feedback === 'correct' ? 'correct' : feedback === 'wrong' ? 'wrong' : ''}`}>
          <h2>
            {feedback === 'correct'
              ? t.correct
              : feedback === 'wrong'
                ? t.wrong
                : feedback === 'pending'
                  ? t.waitingReveal
                  : t.timesUp}
          </h2>
          <AnswerGrid
            options={options}
            selected={myAnswer?.choice ?? null}
            correct={q.correct}
            reveal
            disabled
            dir={textDir(text)}
          />
        </div>
      )}

      {room.status === 'leaderboard' && (
        <div className="question-stage">
          <Leaderboard players={room.players} title={t.leaderboard} meId={session.playerId} />
        </div>
      )}
    </div>
  )
}
