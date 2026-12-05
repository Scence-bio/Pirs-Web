import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useLocale } from '../i18n/LocaleContext'
import { initialOf, textDir } from '../utils/format'
import UserText from './UserText'

export default function ProfileMenu() {
  const { t } = useLocale()
  const { user, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return undefined
    function onDoc(e) {
      if (!rootRef.current?.contains(e.target)) setOpen(false)
    }
    function onKey(e) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!user) {
    return (
      <Link to="/auth" className="btn btn-join btn-sm profile-signin">
        <span className="profile-signin-full">{t.signIn}</span>
        <span className="profile-signin-short" aria-hidden="true">
          {t.signInShort}
        </span>
      </Link>
    )
  }

  const display = (user.displayName || user.email || t.myProfile).trim()

  return (
    <div className="profile-menu" ref={rootRef}>
      <button
        type="button"
        className="profile-trigger"
        aria-expanded={open}
        aria-controls={menuId}
        aria-haspopup="menu"
        aria-label={t.myProfile}
        title={t.myProfile}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="profile-avatar" aria-hidden="true">
          {initialOf(display)}
        </span>
        <span className="profile-trigger-text">
          <span className="profile-trigger-kicker">{t.myProfile}</span>
          {/* The direction sits on the clipping box itself, so a long Latin name on a
              right-to-left page keeps its start and loses its end to the ellipsis. */}
          <span className="profile-trigger-name" dir={textDir(display)}>
            {display}
          </span>
        </span>
      </button>

      {open && (
        <div className="profile-dropdown" id={menuId} role="menu">
          <div className="profile-dropdown-head">
            <span className="profile-avatar lg" aria-hidden="true">
              {initialOf(display)}
            </span>
            <div className="profile-dropdown-who">
              <p className="profile-dropdown-kicker">{t.myProfile}</p>
              <strong>
                <UserText text={display} />
              </strong>
              {user.email && (
                <p>
                  <UserText text={user.email} dir="ltr" />
                </p>
              )}
            </div>
          </div>
          <p className="profile-ownership">{t.profileMine}</p>
          <Link
            to="/account"
            role="menuitem"
            className="profile-account"
            onClick={() => setOpen(false)}
          >
            {t.account}
          </Link>
          <button
            type="button"
            role="menuitem"
            className="profile-signout"
            onClick={() => {
              setOpen(false)
              signOut()
            }}
          >
            {t.signOut}
          </button>
        </div>
      )}
    </div>
  )
}
