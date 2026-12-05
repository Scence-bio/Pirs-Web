import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Navigate, useNavigate } from 'react-router-dom'
import { useLocale } from '../i18n/LocaleContext'
import { useGame } from '../context/GameContext'
import { joinUrlForPin, localize, toEasternDigits } from '../utils/format'
import { idle } from '../lib/idle'
import { readyAudio, unlockAudio } from '../lib/sound'
import { loadHostPage, loadPlayPage, loadResultsPage, preloadRoutes } from '../routes'
import GameLoading from '../components/GameLoading'
import LangSwitch from '../components/LangSwitch'
import QrCode from '../components/QrCode'
import UserText from '../components/UserText'

function QrGlyph({ crossed }) {
  return (
    <svg className="chip-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path
        fillRule="evenodd"
        fill="currentColor"
        d="M1 1h6v6H1zm1.5 1.5v3h3v-3zM9 1h6v6H9zm1.5 1.5v3h3v-3zM1 9h6v6H1zm1.5 1.5v3h3v-3zM9 9h2v2H9zm4 0h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2H9zm4 0h2v2h-2z"
      />
      {crossed && <path d="M1 15 15 1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
    </svg>
  )
}

export default function LobbyPage() {
  const { t, locale } = useLocale()
  const { session, room, startQuestion, leaveGame, setSoundEnabled, setCodeOnly } = useGame()
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)
  const [starting, setStarting] = useState(false)
  const [bigQr, setBigQr] = useState(false)
  const qrButton = useRef(null)
  const qrClose = useRef(null)
  const codeOnly = room?.codeOnly === true
  const showBigQr = bigQr && !codeOnly

  // Back to the small code, so the keyboard carries on from where it opened.
  const closeBigQr = useCallback(() => {
    setBigQr(false)
    qrButton.current?.focus()
  }, [])

  useEffect(() => {
    if (!showBigQr) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') closeBigQr()
      if (e.key === 'Tab') {
        // Close is the only control here; Tab must not reach "Leave" behind the layer.
        e.preventDefault()
        qrClose.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showBigQr, closeBigQr])

  // The game's screens download while everyone waits here, not when the first question starts.
  const role = session?.role
  useEffect(() => {
    if (!role) return undefined
    return idle(() => preloadRoutes(role === 'host' ? loadHostPage : loadPlayPage, loadResultsPage))
  }, [role])

  // Sound is made ready while waiting, so the start of the game does not wait for it.
  const wantsSound = Boolean(room) && room.soundEnabled !== false
  useEffect(() => (wantsSound ? readyAudio() : undefined), [wantsSound])

  useEffect(() => {
    if (!room) return
    if (room.status === 'question' || room.status === 'reveal' || room.status === 'leaderboard') {
      navigate(session?.role === 'host' ? '/host' : '/play', { replace: true })
    }
    if (room.status === 'finished') {
      navigate('/results', { replace: true })
    }
  }, [room, session, navigate])

  if (!session) return <Navigate to="/" replace />
  if (!room) return <GameLoading />

  const isHost = session.role === 'host'
  const title = localize(room.quiz.title, locale)
  const soundOn = room.soundEnabled !== false
  const joinUrl = joinUrlForPin(room.pin)
  const site = new URL(joinUrl)
  // Where players type the code: the address without "https://" and the PIN.
  const address = `${site.host}${site.pathname}`.replace(/\/$/, '')
  const canShare = typeof navigator.share === 'function'
  const pinText = toEasternDigits(room.pin, locale)

  async function copyJoinLink() {
    try {
      await navigator.clipboard.writeText(joinUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt(t.copyJoinLink, joinUrl)
    }
  }

  async function shareJoinLink() {
    try {
      await navigator.share({ title: t.brand, text: `${t.shareJoinText} ${title}`, url: joinUrl })
    } catch (err) {
      // Closing the share sheet is not an error; anything else falls back to copying.
      if (err?.name !== 'AbortError') copyJoinLink()
    }
  }

  return (
    <div className="lobby-screen">
      <header className="game-top">
        <button
          type="button"
          className="linkish"
          onClick={() => {
            leaveGame()
            navigate('/')
          }}
        >
          {t.leave}
        </button>
        <LangSwitch />
      </header>

      <div className="lobby-main">
        <p className="eyebrow">{t.lobbyTitle}</p>
        <h1>
          <UserText text={title} />
        </h1>

        {isHost ? (
          <section className={`pin-board join-board${codeOnly ? ' code-only' : ''}`} aria-label={t.joinWays}>
            <div className="join-code">
              <p className="join-at">
                {t.joinAt}{' '}
                <bdi className="join-address" dir="ltr">
                  {address}
                </bdi>
              </p>
              <span>{t.gamePin}</span>
              <strong className="pin-digits">{pinText}</strong>
              {!codeOnly && (
                <div className="join-link-actions">
                  <button type="button" className="btn btn-join copy-link-btn" onClick={copyJoinLink}>
                    {copied ? t.linkCopied : t.copyJoinLink}
                  </button>
                  {canShare && (
                    <button type="button" className="btn btn-create" onClick={shareJoinLink}>
                      {t.shareJoinLink}
                    </button>
                  )}
                </div>
              )}
            </div>
            {!codeOnly && (
              <button type="button" className="join-qr" ref={qrButton} onClick={() => setBigQr(true)} title={t.qrEnlarge}>
                <QrCode url={joinUrl} label={t.qrLabel} />
                <span>{t.scanToJoin}</span>
              </button>
            )}
          </section>
        ) : (
          <div className="pin-board">
            <span>{t.gamePin}</span>
            <strong className="pin-digits">{pinText}</strong>
          </div>
        )}

        {isHost && (
          <div className="lobby-chips">
            <button
              type="button"
              className={`sound-chip ${soundOn ? 'on' : 'off'}`}
              onClick={() => {
                unlockAudio()
                setSoundEnabled(!soundOn)
              }}
              aria-pressed={soundOn}
            >
              <span className="sound-glyph" aria-hidden="true">
                {soundOn ? '♪' : '✕'}
              </span>
              {soundOn ? t.soundOn : t.soundOff}
            </button>
            <button
              type="button"
              className={`sound-chip ${codeOnly ? 'off' : 'on'}`}
              onClick={() => setCodeOnly(!codeOnly)}
              aria-pressed={codeOnly}
            >
              <QrGlyph crossed={codeOnly} />
              {codeOnly ? t.joinCodeOnly : t.joinAllWays}
            </button>
          </div>
        )}

        {/* On the body: the lobby's entry animation would hold a fixed layer inside it. */}
        {showBigQr &&
          createPortal(
            <div className="qr-full" role="dialog" aria-modal="true" aria-label={t.qrLabel} onClick={closeBigQr}>
              <QrCode url={joinUrl} label={t.qrLabel} />
              <p className="qr-full-pin">
                {t.gamePin} <strong>{pinText}</strong>
              </p>
              <button type="button" className="btn btn-join" ref={qrClose} autoFocus onClick={closeBigQr}>
                {t.promoClose}
              </button>
            </div>,
            document.body,
          )}

        <div className="players-board">
          <h2>
            {t.players} ({toEasternDigits(room.players.length, locale)})
          </h2>
          {room.players.length === 0 ? (
            <p className="muted">{isHost ? t.waitingPlayers : t.youAreIn}</p>
          ) : (
            <ul className="player-chips">
              {room.players.map((p) => (
                <li key={p.id} className={p.id === session.playerId ? 'me' : ''}>
                  <UserText text={p.name} />
                </li>
              ))}
            </ul>
          )}
        </div>

        {isHost ? (
          <button
            type="button"
            className="btn btn-host"
            disabled={room.players.length < 1 || starting}
            onClick={() => {
              if (starting) return
              setStarting(true)
              if (soundOn) unlockAudio()
              Promise.resolve(startQuestion())
                .then((ok) => {
                  if (ok) navigate('/host')
                })
                .finally(() => setStarting(false))
            }}
          >
            {room.players.length < 1 ? t.needPlayers : t.startGame}
          </button>
        ) : (
          <p className="waiting-pulse">{t.youAreIn}</p>
        )}
      </div>
    </div>
  )
}
