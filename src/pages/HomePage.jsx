import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLocale } from '../i18n/LocaleContext'
import { useAuth } from '../context/AuthContext'
import { useGame } from '../context/GameContext'
import { QUIZZES, quizTimeRange } from '../data/quizzes'
import { listSharedQuizzes, listUserQuizzes, removeUserQuiz } from '../lib/quizStore'
import { loadLobbyPage, preloadRoutes } from '../routes'
import { localize, normalizeDigits, shortNickname, textDir, toEasternDigits } from '../utils/format'
import BrandMark from '../components/BrandMark'
import LangSwitch from '../components/LangSwitch'
import Maker from '../components/Maker'
import MakerIcon from '../components/MakerIcon'
import ProfileMenu from '../components/ProfileMenu'
import UserText from '../components/UserText'

export default function HomePage() {
  const { t, locale } = useLocale()
  const { user, loading: accountLoading, ensureAuth, warmAccount } = useAuth()
  const { joinGame, hostGame, session, room, prepareGame } = useGame()
  const navigate = useNavigate()
  const [mode, setMode] = useState(null)
  const [pin, setPin] = useState('')
  const [name, setName] = useState(() => localStorage.getItem('pirs-nick') || '')
  const [error, setError] = useState('')
  const [joining, setJoining] = useState(false)
  const [hosting, setHosting] = useState(false)
  const [hostError, setHostError] = useState('')
  const [exportingQuiz, setExportingQuiz] = useState('')
  const [exportError, setExportError] = useState('')
  const [myQuizzes, setMyQuizzes] = useState([])
  const [sharedQuizzes, setSharedQuizzes] = useState([])
  const [loadingQuizzes, setLoadingQuizzes] = useState(false)
  const pinRef = useRef(null)
  const nameRef = useRef(null)
  // A swipe back in the middle of a game lands here: one tap returns to it.
  const liveGame = Boolean(session && room && room.pin === session.pin && room.status !== 'finished')
  const gamePath = room?.status === 'lobby' ? '/lobby' : session?.role === 'host' ? '/host' : '/play'
  const joinLock = useRef(false)

  const refreshQuizzes = useCallback(async () => {
    setLoadingQuizzes(true)
    try {
      const [mine, shared] = await Promise.all([
        user ? listUserQuizzes(user) : Promise.resolve([]),
        listSharedQuizzes().catch((err) => {
          console.warn(err)
          return []
        }),
      ])
      setMyQuizzes(mine)
      const mineIds = new Set(mine.map((q) => q.id))
      setSharedQuizzes(shared.filter((q) => !mineIds.has(q.id)))
    } catch (err) {
      console.warn(err)
    } finally {
      setLoadingQuizzes(false)
    }
  }, [user])

  useEffect(() => {
    if (mode === 'host') refreshQuizzes()
  }, [mode, refreshQuizzes])

  // A device with an account shows it soon; a join link never waits for one.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('pin')) return undefined
    return warmAccount()
  }, [warmAccount])

  // Choosing a quiz takes a while: measure the clock meanwhile, so the room opens at once.
  useEffect(() => {
    if (mode === 'host') prepareGame()
  }, [mode, prepareGame])

  useEffect(() => {
    if (user?.displayName && !localStorage.getItem('pirs-nick')) {
      // A full name is often longer than a nickname may be: whole words that fit.
      setName(shortNickname(user.displayName))
    }
  }, [user])

  const clearPinFromUrl = useCallback(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('pin')) return
    url.searchParams.delete('pin')
    const q = url.searchParams.toString()
    window.history.replaceState({}, '', url.pathname + (q ? `?${q}` : '') + url.hash)
  }, [])

  const attemptJoin = useCallback(
    async (pinValue, nameValue) => {
      const cleanPin = normalizeDigits(pinValue)
      // By characters, as the room does: a cut emoji would make the join fail.
      const trimmed = Array.from(String(nameValue || '').trim()).slice(0, 16).join('').trim()
      if (cleanPin.length < 6 || !trimmed || joinLock.current) return false

      // Already seated in this room — just open lobby
      if (session?.role === 'player' && session.pin === cleanPin) {
        clearPinFromUrl()
        navigate('/lobby')
        return true
      }

      joinLock.current = true
      setJoining(true)
      setError('')
      localStorage.setItem('pirs-nick', trimmed)
      // The lobby's code downloads beside the join instead of after it.
      preloadRoutes(loadLobbyPage)
      try {
        const res = await joinGame(cleanPin, trimmed)
        if (!res.ok) {
          const map = {
            not_found: t.errNotFound,
            started: t.errStarted,
            name: t.errName,
            taken: t.errTaken,
            network: t.errNetwork,
          }
          setError(map[res.error] || t.errNotFound)
          return false
        }
        clearPinFromUrl()
        navigate('/lobby')
        return true
      } finally {
        joinLock.current = false
        setJoining(false)
      }
    },
    [joinGame, navigate, t, clearPinFromUrl, session],
  )

  useEffect(() => {
    if (user && new URLSearchParams(window.location.search).get('host') === '1') {
      setMode('host')
    }
  }, [user])

  // Prefill from ?pin=; auto-join once when nickname is available
  useEffect(() => {
    const fromUrl = normalizeDigits(new URLSearchParams(window.location.search).get('pin') || '')
    if (!fromUrl) return
    setPin(fromUrl)
    setMode(null)

    if (session?.role === 'player' && session.pin === fromUrl) {
      clearPinFromUrl()
      navigate('/lobby')
      return
    }

    const nick = (localStorage.getItem('pirs-nick') || shortNickname(user?.displayName)).trim()
    if (fromUrl.length === 6 && nick) {
      const guardKey = `pirs-deeplink:${fromUrl}:${nick.toLowerCase()}`
      if (sessionStorage.getItem(guardKey) === '1') return
      sessionStorage.setItem(guardKey, '1')
      setName(nick)
      attemptJoin(fromUrl, nick)
      return
    }
    requestAnimationFrame(() => {
      if (fromUrl.length === 6) nameRef.current?.focus()
      else pinRef.current?.focus()
    })
  }, [user?.displayName, attemptJoin, session, navigate, clearPinFromUrl])

  async function onHost(quizId) {
    if (hosting) return
    setHosting(true)
    setHostError('')
    try {
      const gamePin = await hostGame(quizId)
      if (gamePin) navigate('/lobby')
      else setHostError(t.errHost)
    } finally {
      setHosting(false)
    }
  }

  async function onExportQuiz(e, quiz, includeAnswers) {
    e.preventDefault()
    e.stopPropagation()
    if (exportingQuiz) return
    const exportKey = `${quiz.id}:${includeAnswers ? 'answers' : 'questions'}`
    setExportingQuiz(exportKey)
    setExportError('')
    try {
      const { downloadQuizDocx } = await import('../lib/quizDocx.js')
      await downloadQuizDocx(quiz, locale, includeAnswers)
    } catch (err) {
      console.warn('[docx export]', err)
      setExportError(t.exportDocxFailed)
    } finally {
      setExportingQuiz('')
    }
  }

  async function onDelete(e, id) {
    e.stopPropagation()
    if (!user) return
    await removeUserQuiz(user, id)
    refreshQuizzes()
  }

  function onJoinSubmit(e) {
    e.preventDefault()
    attemptJoin(pin, name)
  }

  function onPinChange(raw) {
    const next = normalizeDigits(raw)
    // The first digit opens the connection, so it is ready by the time the PIN is complete.
    if (next) prepareGame()
    setPin(next)
    setError('')
    if (next.length === 6) {
      const nick = name.trim()
      if (nick) {
        attemptJoin(next, nick)
      } else {
        requestAnimationFrame(() => nameRef.current?.focus())
      }
    }
  }

  function onPinPaste(e) {
    const text = e.clipboardData?.getData('text') || ''
    // Accept raw PIN or a full join URL containing ?pin=
    let digits = normalizeDigits(text)
    try {
      if (text.includes('pin=')) {
        const u = new URL(text.trim())
        digits = normalizeDigits(u.searchParams.get('pin') || digits)
      }
    } catch {
      /* plain text paste */
    }
    if (!digits) return
    e.preventDefault()
    onPinChange(digits)
  }

  /** The account, waiting for it on a device that may have one; otherwise off to signing in. */
  async function requireAuth(path) {
    const account = user || (accountLoading ? await ensureAuth() : null)
    if (account) return true
    navigate(`/auth?next=${encodeURIComponent(path)}`)
    return false
  }

  function renderQuizCard(quiz, { deletable } = {}) {
    return (
      <div key={quiz.id} className="quiz-card-wrap">
        <button
          type="button"
          className="quiz-card"
          disabled={hosting}
          onClick={() => onHost(quiz.id)}
        >
          <h3>
            <UserText text={localize(quiz.title, locale)} />
          </h3>
          <p>
            <UserText text={localize(quiz.description, locale)} />
          </p>
          {quiz.shared && <span className="quiz-shared">{t.forEveryone}</span>}
          <span className="quiz-meta">
            {toEasternDigits(quiz.questions.length, locale)} {t.questions}
            {/* A middle dot beside Eastern Arabic digits reads as zero. */}
            {locale === 'en' ? ' · ' : '، '}
            {(() => {
              const { min, max } = quizTimeRange(quiz)
              return min === max
                ? `${toEasternDigits(min, locale)} ${t.seconds}`
                : `${toEasternDigits(min, locale)}–${toEasternDigits(max, locale)} ${t.seconds}`
            })()}
          </span>
        </button>
        {deletable && (
          <div className="quiz-card-actions">
            <button
              type="button"
              className="quiz-export"
              disabled={Boolean(exportingQuiz)}
              onClick={(e) => onExportQuiz(e, quiz, false)}
            >
              {exportingQuiz === `${quiz.id}:questions` ? t.exportingDocx : t.downloadDocx}
            </button>
            <button
              type="button"
              className="quiz-export quiz-export-answers"
              disabled={Boolean(exportingQuiz)}
              onClick={(e) => onExportQuiz(e, quiz, true)}
            >
              {exportingQuiz === `${quiz.id}:answers` ? t.exportingDocx : t.downloadDocxAnswers}
            </button>
            <button
              type="button"
              className="quiz-edit"
              onClick={() => navigate(`/create/${quiz.id}`)}
            >
              {t.editQuiz}
            </button>
            <button
              type="button"
              className="quiz-delete"
              onClick={(e) => onDelete(e, quiz.id)}
              aria-label={t.deleteQuiz}
            >
              {t.deleteQuiz}
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="home-screen">
      <header className="home-top">
        <div className="brand-lockup">
          <BrandMark />
          <span className="brand-name">{t.brand}</span>
        </div>
        <div className="home-header-actions">
          <LangSwitch />
          <MakerIcon />
          <ProfileMenu />
        </div>
      </header>

      {mode !== 'host' && (
        <section className="home-hero">
          <h1 className="home-brand">{t.brand}</h1>
          <p className="join-hint">{t.joinHint}</p>

          {liveGame && (
            <button type="button" className="btn btn-host resume-game" onClick={() => navigate(gamePath)}>
              {t.backToGame}
            </button>
          )}

          <form className="join-hero" onSubmit={onJoinSubmit}>
            <label className="join-pin-label" htmlFor="join-pin">
              {t.enterPin}
            </label>
            <input
              id="join-pin"
              ref={pinRef}
              className="join-pin-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              enterKeyHint="next"
              maxLength={6}
              value={pin}
              onChange={(e) => onPinChange(e.target.value)}
              onPaste={onPinPaste}
              placeholder={t.pinPlaceholder}
              aria-invalid={Boolean(error)}
              disabled={joining}
              autoFocus
            />

            <label className="join-name-label" htmlFor="join-name">
              {t.nickname}
            </label>
            <input
              id="join-name"
              ref={nameRef}
              className="join-name-input"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setError('')
              }}
              placeholder={t.nicknamePlaceholder}
              dir={textDir(name)}
              maxLength={16}
              autoComplete="nickname"
              enterKeyHint="go"
              disabled={joining}
            />

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              className="btn btn-join join-submit"
              disabled={joining || pin.length < 6 || !name.trim()}
            >
              {joining ? t.joining : t.join}
            </button>
          </form>

          <div className="home-cta home-cta-secondary" role="group" aria-label={t.orHost}>
            <p className="cta-divider">{t.orHost}</p>
            <button
              type="button"
              className="btn btn-host"
              onClick={async () => {
                if (await requireAuth('/?host=1')) setMode('host')
              }}
            >
              {t.hostCta}
            </button>
            <button
              type="button"
              className="btn btn-create"
              onClick={async () => {
                if (await requireAuth('/create')) navigate('/create')
              }}
            >
              {t.createCta}
            </button>
          </div>
        </section>
      )}

      {mode === 'host' && (
        <section className="panel quiz-pick">
          <div className="panel-head">
            <h2>{t.pickQuiz}</h2>
            <button type="button" className="linkish" onClick={() => setMode(null)}>
              {t.backHome}
            </button>
          </div>

          {hostError && (
            <p className="form-error" role="alert">
              {hostError}
            </p>
          )}

          <button
            type="button"
            className="btn btn-create create-inline"
            onClick={() => navigate('/create')}
          >
            + {t.createCta}
          </button>

          <h3 className="quiz-section-title">{t.myQuizzes}</h3>
          {loadingQuizzes ? (
            <p className="muted">{t.loading}</p>
          ) : myQuizzes.length > 0 ? (
            <div className="quiz-grid">
              {myQuizzes.map((quiz) => renderQuizCard(quiz, { deletable: true }))}
            </div>
          ) : (
            <p className="muted">{t.noMyQuizzes}</p>
          )}
          {exportError && <p className="form-error" role="alert">{exportError}</p>}

          <h3 className="quiz-section-title">{t.readyQuizzes}</h3>
          <div className="quiz-grid">
            {sharedQuizzes.map((quiz) => renderQuizCard(quiz))}
            {QUIZZES.map((quiz) => renderQuizCard(quiz))}
          </div>
        </section>
      )}

      <Maker />
    </div>
  )
}
