import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useLocale } from '../i18n/LocaleContext'
import { useAuth } from '../context/AuthContext'
import {
  DISPLAY_NAME_MAX,
  PASSWORD_MIN,
  accountError,
  changePassword,
  cleanDisplayName,
  confirmIdentity,
  deleteAccount,
  loadAccountTools,
  quizTotals,
  saveDisplayName,
} from '../lib/account'
import { localAccountCreatedAt } from '../lib/localAuth'
import {
  NICKNAME_MAX,
  formatDate,
  initialOf,
  shortNickname,
  textDir,
  toEasternDigits,
} from '../utils/format'
import BrandMark from '../components/BrandMark'
import LangSwitch from '../components/LangSwitch'
import MakerIcon from '../components/MakerIcon'
import ProfileMenu from '../components/ProfileMenu'
import UserText from '../components/UserText'

const NICK_KEY = 'pirs-nick'

function savedNickname() {
  try {
    return localStorage.getItem(NICK_KEY) || ''
  } catch {
    return ''
  }
}

/** The message for each failure from accountError, as a translation key. */
const ERROR_KEYS = {
  wrong_password: 'errWrongPassword',
  wrong_account: 'errWrongAccount',
  weak_password: 'errWeakPassword',
  too_many: 'errTooMany',
  network: 'errNetwork',
  popup_blocked: 'errPopupBlocked',
  empty: 'errNameEmpty',
}

const errorKey = (why) => ERROR_KEYS[why] || 'errAccountFailed'

/**
 * A message under a form: green when done, red when it failed. It holds a
 * translation key, not text, so it follows a language change.
 */
function Note({ note }) {
  const { t } = useLocale()
  if (!note) return null
  return note.ok ? (
    <p className="form-info" role="status">
      {t[note.key]}
    </p>
  ) : (
    <p className="form-error" role="alert">
      {t[note.key]}
    </p>
  )
}

function AccountSections({ user, tools }) {
  const { t, locale } = useLocale()
  const { signOut, refreshUser } = useAuth()
  const navigate = useNavigate()
  const ids = useId()
  const local = user.provider !== 'firebase'
  const methods = local ? ['local'] : user.methods || ['password']
  const usesPassword = local || methods.includes('password')
  const createdAt = local ? localAccountCreatedAt() : user.createdAt

  const [name, setName] = useState(user.displayName || '')
  const [nameNote, setNameNote] = useState(null)
  const [nameBusy, setNameBusy] = useState(false)

  const [nick, setNick] = useState(() => savedNickname() || shortNickname(user.displayName))
  const [nickNote, setNickNote] = useState(null)

  const [totals, setTotals] = useState(null)

  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [passNote, setPassNote] = useState(null)
  const [passBusy, setPassBusy] = useState(false)

  const [understood, setUnderstood] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteNote, setDeleteNote] = useState(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    let live = true
    quizTotals(user)
      .then((next) => live && setTotals(next))
      .catch(() => live && setTotals(false))
    return () => {
      live = false
    }
  }, [user])

  async function onSaveName(e) {
    e.preventDefault()
    if (nameBusy) return
    setNameNote(null)
    setNameBusy(true)
    try {
      const saved = await saveDisplayName(user, name)
      setName(saved)
      await refreshUser()
      setNameNote({ ok: true, key: 'saved' })
    } catch (err) {
      setNameNote({ ok: false, key: errorKey(err?.code === 'empty' ? 'empty' : accountError(err)) })
    } finally {
      setNameBusy(false)
    }
  }

  function onSaveNick(e) {
    e.preventDefault()
    const clean = Array.from(nick.trim()).slice(0, NICKNAME_MAX).join('').trim()
    if (!clean) {
      setNickNote({ ok: false, key: 'errNameEmpty' })
      return
    }
    try {
      localStorage.setItem(NICK_KEY, clean)
    } catch {
      setNickNote({ ok: false, key: 'errAccountFailed' })
      return
    }
    setNick(clean)
    setNickNote({ ok: true, key: 'saved' })
  }

  async function onChangePassword(e) {
    e.preventDefault()
    if (passBusy) return
    setPassNote(null)
    setPassBusy(true)
    try {
      await changePassword(user, current, next)
      setCurrent('')
      setNext('')
      setPassNote({ ok: true, key: 'passwordChanged' })
    } catch (err) {
      setPassNote({ ok: false, key: errorKey(accountError(err)) })
    } finally {
      setPassBusy(false)
    }
  }

  async function onSignOut() {
    navigate('/', { replace: true })
    await signOut()
  }

  async function onDelete() {
    if (!understood || deleting) return
    if (usesPassword && !deletePassword) {
      setDeleteNote({ ok: false, key: 'errWrongPassword' })
      return
    }
    // First, before any wait: with Google this opens a window, which Safari allows only straight from a click.
    const confirmed = confirmIdentity(tools, user, deletePassword)
    setDeleteNote(null)
    setDeleting(true)
    try {
      await confirmed
      await deleteAccount(tools, user)
      navigate('/', { replace: true })
      await refreshUser()
    } catch (err) {
      const why = accountError(err)
      if (why !== 'cancelled') setDeleteNote({ ok: false, key: errorKey(why) })
      setDeleting(false)
    }
  }

  const display = user.displayName || user.email || t.myProfile
  const number = (n) => (totals ? toEasternDigits(n, locale) : '…')

  return (
    <>
      <section className="panel account-hero" aria-labelledby={`${ids}-who`}>
        <span className="account-avatar" aria-hidden="true">
          {initialOf(display)}
        </span>
        <div className="account-who">
          <p className="account-kicker">{t.account}</p>
          <h1 id={`${ids}-who`}>
            <UserText text={display} />
          </h1>
          {user.email && (
            <p className="account-email">
              <span dir="ltr">{user.email}</span>
            </p>
          )}
          <ul className="account-facts">
            {methods.map((m) => (
              <li key={m}>
                {t.signsInWith}{' '}
                {m === 'google' ? t.methodGoogle : m === 'local' ? t.methodLocal : t.methodPassword}
              </li>
            ))}
            {createdAt && (
              <li>
                {t.memberSince} {formatDate(createdAt, locale)}
              </li>
            )}
          </ul>
        </div>
      </section>

      <section className="panel account-card" aria-labelledby={`${ids}-name`}>
        <h2 id={`${ids}-name`}>{t.displayName}</h2>
        <p>{t.nameHint}</p>
        <form className="account-form" onSubmit={onSaveName}>
          <input
            aria-labelledby={`${ids}-name`}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNameNote(null)
            }}
            maxLength={DISPLAY_NAME_MAX * 2}
            placeholder={t.displayNamePlaceholder}
            dir={textDir(name)}
            autoComplete="name"
          />
          <Note note={nameNote} />
          <button
            type="submit"
            className="btn btn-create"
            disabled={nameBusy || !cleanDisplayName(name) || cleanDisplayName(name) === user.displayName}
          >
            {nameBusy ? '…' : t.save}
          </button>
        </form>
      </section>

      <section className="panel account-card" aria-labelledby={`${ids}-nick`}>
        <h2 id={`${ids}-nick`}>{t.nickname}</h2>
        <p>{t.nickHint}</p>
        <form className="account-form" onSubmit={onSaveNick}>
          <input
            aria-labelledby={`${ids}-nick`}
            value={nick}
            onChange={(e) => {
              setNick(e.target.value)
              setNickNote(null)
            }}
            maxLength={NICKNAME_MAX}
            placeholder={t.nicknamePlaceholder}
            dir={textDir(nick)}
            autoComplete="nickname"
          />
          <Note note={nickNote} />
          <button type="submit" className="btn btn-create" disabled={!nick.trim()}>
            {t.save}
          </button>
        </form>
      </section>

      <section className="panel account-card" aria-labelledby={`${ids}-quizzes`}>
        <h2 id={`${ids}-quizzes`}>{t.myQuizzes}</h2>
        {totals === false ? (
          <p className="form-error" role="alert">
            {t.errNetwork}
          </p>
        ) : (
          <dl className="account-stats">
            <div>
              <dt>{t.statQuizzes}</dt>
              <dd>{number(totals?.quizzes)}</dd>
            </div>
            <div>
              <dt>{t.questions}</dt>
              <dd>{number(totals?.questions)}</dd>
            </div>
            <div>
              <dt>{t.statPictures}</dt>
              <dd>{number(totals?.pictures)}</dd>
            </div>
          </dl>
        )}
        <div className="account-row">
          <button type="button" className="btn btn-host" onClick={() => navigate('/?host=1')}>
            {t.hostCta}
          </button>
          <button type="button" className="btn btn-create" onClick={() => navigate('/create')}>
            {t.createCta}
          </button>
        </div>
      </section>

      <section className="panel account-card" aria-labelledby={`${ids}-pass`}>
        <h2 id={`${ids}-pass`}>{t.passwordTitle}</h2>
        {usesPassword ? (
          <form className="account-form" onSubmit={onChangePassword}>
            {/* Lets the browser's password manager tie the new password to the account. */}
            <input type="email" value={user.email || ''} autoComplete="username" readOnly hidden />
            <label>
              {t.currentPassword}
              <input
                type="password"
                value={current}
                onChange={(e) => {
                  setCurrent(e.target.value)
                  setPassNote(null)
                }}
                autoComplete="current-password"
                dir="ltr"
                required
              />
            </label>
            <label>
              {t.newPassword}
              <input
                type="password"
                value={next}
                onChange={(e) => {
                  setNext(e.target.value)
                  setPassNote(null)
                }}
                placeholder={t.passwordPlaceholder}
                autoComplete="new-password"
                minLength={PASSWORD_MIN}
                dir="ltr"
                required
              />
            </label>
            <Note note={passNote} />
            <button type="submit" className="btn btn-create" disabled={passBusy || !current || !next}>
              {passBusy ? '…' : t.changePasswordCta}
            </button>
          </form>
        ) : (
          <p>{t.googlePasswordNote}</p>
        )}
      </section>

      <section className="panel account-card" aria-labelledby={`${ids}-out`}>
        <h2 id={`${ids}-out`}>{t.signOut}</h2>
        <p>{t.signOutHint}</p>
        <button type="button" className="btn btn-join" onClick={onSignOut}>
          {t.signOut}
        </button>
      </section>

      <section className="panel account-card account-danger" aria-labelledby={`${ids}-delete`}>
        <h2 id={`${ids}-delete`}>{t.deleteAccountTitle}</h2>
        <p>{t.deleteAccountBody}</p>
        <div className="account-form">
          {usesPassword ? (
            <label>
              {t.currentPassword}
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => {
                  setDeletePassword(e.target.value)
                  setDeleteNote(null)
                }}
                autoComplete="current-password"
                dir="ltr"
              />
            </label>
          ) : (
            <p className="account-note">{t.deleteGoogleNote}</p>
          )}
          <label className="account-check">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
            />
            <span>{t.deleteConfirm}</span>
          </label>
          <Note note={deleteNote} />
          <button
            type="button"
            className="btn btn-danger"
            onClick={onDelete}
            disabled={!understood || deleting || (usesPassword && !deletePassword) || (!local && !tools)}
          >
            {deleting ? t.deleting : t.deleteAccountCta}
          </button>
        </div>
      </section>
    </>
  )
}

export default function AccountPage() {
  const { t } = useLocale()
  const { user, loading, ensureAuth } = useAuth()
  const navigate = useNavigate()
  const [tools, setTools] = useState(null)
  const hadUser = useRef(false)

  useEffect(() => {
    ensureAuth()
    let live = true
    loadAccountTools()
      .then((ready) => live && setTools(ready))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [ensureAuth])

  // Signed out here (or the account deleted): home. Never signed in: the sign-in page, then back.
  useEffect(() => {
    if (user) {
      hadUser.current = true
      return
    }
    if (loading) return
    navigate(hadUser.current ? '/' : `/auth?next=${encodeURIComponent('/account')}`, { replace: true })
  }, [user, loading, navigate])

  return (
    <div className="account-screen">
      <header className="home-top">
        <Link to="/" className="brand-lockup">
          <BrandMark />
          <span className="brand-name">{t.brand}</span>
        </Link>
        <div className="home-header-actions">
          <LangSwitch />
          <MakerIcon />
          <ProfileMenu />
        </div>
      </header>

      {user ? (
        <AccountSections key={user.id} user={user} tools={tools} />
      ) : (
        <div className="route-fallback" role="status" aria-live="polite" />
      )}

      <Link to="/" className="linkish account-back">
        {t.backHome}
      </Link>
    </div>
  )
}
