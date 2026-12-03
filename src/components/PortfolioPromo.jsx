import { useCallback, useEffect, useId, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useGame } from '../context/GameContext'
import { useLocale } from '../i18n/LocaleContext'

const PORTFOLIO_URL = 'https://mahmodfaqe.github.io/'
const SEEN_KEY = 'pirs-portfolio-promo'
const SHOW_AFTER_MS = 2500
const avatarSrc = `${import.meta.env.BASE_URL}promo/mahmood-faqe.jpg`

function alreadySeen() {
  try {
    return localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    // Without storage the card would return on every visit, so it stays away.
    return true
  }
}

function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, '1')
  } catch {
    /* storage unavailable */
  }
}

/**
 * Introduces the maker of Pirs once per device, with a link to his portfolio.
 * It waits for a calm screen (home, a player's lobby, the results) and never
 * covers a running question; the stylesheet hides it while a phone keyboard is open.
 */
export default function PortfolioPromo() {
  const { t } = useLocale()
  const { session } = useGame()
  const { pathname, search } = useLocation()
  const [due, setDue] = useState(false)
  const [done, setDone] = useState(alreadySeen)
  const titleId = useId()

  // A join link on the home page is about to open the lobby; wait for it there.
  const calm =
    (pathname === '/' && !new URLSearchParams(search).has('pin')) ||
    pathname === '/results' ||
    (pathname === '/lobby' && session?.role === 'player')
  const visible = due && calm && !done

  useEffect(() => {
    if (done || !calm || due) return undefined
    const id = window.setTimeout(() => setDue(true), SHOW_AFTER_MS)
    return () => window.clearTimeout(id)
  }, [done, calm, due])

  const close = useCallback(() => {
    markSeen()
    setDone(true)
  }, [])

  useEffect(() => {
    if (!visible) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible, close])

  if (!visible) return null

  return (
    <aside
      className="promo"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
    >
      <button type="button" className="promo-close" onClick={close} aria-label={t.promoClose}>
        <span aria-hidden="true">×</span>
      </button>
      <p className="promo-eyebrow">{t.promoEyebrow}</p>
      <div className="promo-person">
        <img className="promo-avatar" src={avatarSrc} alt="" width="64" height="64" decoding="async" />
        <div className="promo-who">
          <h2 id={titleId} className="promo-name">
            <span dir="ltr" lang="en">
              Mahmood Faqe
            </span>
          </h2>
          <p className="promo-role">{t.promoRole}</p>
        </div>
      </div>
      <p className="promo-body">{t.promoBody}</p>
      <div className="promo-actions">
        <a className="btn btn-host promo-cta" href={PORTFOLIO_URL} target="_blank" rel="noopener" onClick={close}>
          {t.promoCta}
          <span className="promo-arrow" aria-hidden="true">
            ↗
          </span>
        </a>
        <button type="button" className="promo-dismiss" onClick={close}>
          {t.promoDismiss}
        </button>
      </div>
    </aside>
  )
}
